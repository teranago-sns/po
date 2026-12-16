import React, { useMemo, useRef, useState, useEffect } from 'react';
import {
  ShoppingBag,
  Plus,
  Search,
  Edit2,
  Trash2,
  X,
  Upload,
  Download,
  FileSpreadsheet,
  Tags,
  Layers,
  Factory,
  AlertTriangle,
  CheckCircle2,
  Check,
  Loader2,
  Info,
  RotateCcw,
} from 'lucide-react';
import {
  ItemCategoryMaster,
  ItemClassificationMaster,
  ItemMakerMaster,
  ItemMaster,
  ItemMasterBulkImportResult,
  ItemMasterDuplicateMode,
} from '../../types';
import {
  downloadItemMasterTemplateCsv,
  downloadItemMasterTemplateXlsx,
  exportItemMastersToXlsx,
  findTaxonomyMatch,
  matchesItemCategory,
  matchesItemClassification,
  matchesItemMaker,
  ParsedItemImportRow,
  ParsedItemImportSummary,
  parseItemMasterImportFile,
} from '../../utils/itemMasterTaxonomy';
import { ConfirmModal, ConfirmModalState } from '../ConfirmModal';

interface ItemMasterAdminSectionProps {
  itemMasters: ItemMaster[];
  itemClassifications: ItemClassificationMaster[];
  itemCategories: ItemCategoryMaster[];
  itemMakers: ItemMakerMaster[];
  isItemTaxonomyLocalFallback?: boolean;
  onAddItemMaster?: (item: Omit<ItemMaster, 'id'>) => void | Promise<void>;
  onUpdateItemMaster?: (item: ItemMaster) => void | Promise<void>;
  onDeleteItemMaster?: (id: string) => void | Promise<void>;
  onAddItemClassification?: (data: Omit<ItemClassificationMaster, 'id'>) => void | Promise<void>;
  onUpdateItemClassification?: (data: ItemClassificationMaster) => void | Promise<void>;
  onDeleteItemClassification?: (id: string) => void | Promise<void>;
  onAddItemCategory?: (data: Omit<ItemCategoryMaster, 'id'>) => void | Promise<void>;
  onUpdateItemCategory?: (data: ItemCategoryMaster) => void | Promise<void>;
  onDeleteItemCategory?: (id: string) => void | Promise<void>;
  onAddItemMaker?: (data: Omit<ItemMakerMaster, 'id'>) => void | Promise<void>;
  onUpdateItemMaker?: (data: ItemMakerMaster) => void | Promise<void>;
  onDeleteItemMaker?: (id: string) => void | Promise<void>;
  onBulkImportItemMasters?: (
    rows: ParsedItemImportRow[],
    duplicateMode: ItemMasterDuplicateMode
  ) => Promise<ItemMasterBulkImportResult>;
}

type TaxonomyEntry = {
  id: string;
  code: string;
  name: string;
  order: number;
  description?: string;
};

interface TaxonomyCardProps {
  title: string;
  subtitle: string;
  placeholder: string;
  accentClass: string;
  badgeClass: string;
  icon: React.ReactNode;
  entries: TaxonomyEntry[];
  usageCountFn: (entry: TaxonomyEntry) => number;
  onAdd?: (data: Omit<TaxonomyEntry, 'id'>) => void | Promise<void>;
  onUpdate?: (data: TaxonomyEntry) => void | Promise<void>;
  onDelete?: (entry: TaxonomyEntry, usageCount: number) => void;
  protectReplenish?: boolean;
}

function TaxonomyCard({
  title,
  subtitle,
  placeholder,
  accentClass,
  badgeClass,
  icon,
  entries,
  usageCountFn,
  onAdd,
  onUpdate,
  onDelete,
  protectReplenish = false,
}: TaxonomyCardProps) {
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [formError, setFormError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editOrder, setEditOrder] = useState<number>(1);
  const [editError, setEditError] = useState('');

  const handleSubmitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const trimmed = newName.trim();
    if (!trimmed) {
      setFormError('名称を入力してください。');
      return;
    }
    if (entries.some((x) => x.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      setFormError(`「${trimmed}」は既に登録されています。`);
      return;
    }
    await onAdd?.({
      name: trimmed,
      code: newCode.trim(),
      order: entries.length + 1,
    });
    setNewName('');
    setNewCode('');
  };

  const startEdit = (entry: TaxonomyEntry) => {
    setEditingId(entry.id);
    setEditName(entry.name);
    setEditCode(entry.code || '');
    setEditOrder(entry.order || 1);
    setEditError('');
  };

  const handleSaveEdit = async (entry: TaxonomyEntry) => {
    setEditError('');
    const trimmed = editName.trim();
    if (!trimmed) {
      setEditError('名称は必須です。');
      return;
    }
    if (
      entries.some(
        (x) => x.id !== entry.id && x.name.trim().toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      setEditError(`「${trimmed}」は既に登録されています。`);
      return;
    }
    await onUpdate?.({
      ...entry,
      name: trimmed,
      code: editCode.trim() || entry.code,
      order: Number.isFinite(Number(editOrder)) ? Number(editOrder) : entry.order,
    });
    setEditingId(null);
  };

  return (
    <div className="bg-slate-50/70 rounded-2xl border border-slate-200 p-4 flex flex-col gap-3.5">
      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200/80">
        <div>
          <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <span className={`p-1.5 rounded-lg ${accentClass}`}>{icon}</span>
            <span>{title}</span>
            <span className="text-[11px] font-semibold text-slate-500">({entries.length})</span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{subtitle}</p>
        </div>
      </div>

      {/* 追加フォーム */}
      <form onSubmit={handleSubmitAdd} className="space-y-2">
        <div className="flex gap-1.5">
          <input
            type="text"
            value={newName}
            onChange={(e) => {
              setNewName(e.target.value);
              if (formError) setFormError('');
            }}
            placeholder={placeholder}
            className="flex-1 min-w-0 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="submit"
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>追加</span>
          </button>
        </div>
        <input
          type="text"
          value={newCode}
          onChange={(e) => setNewCode(e.target.value)}
          placeholder="コード（省略時は自動採番）"
          className="w-full px-3 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-mono text-slate-700 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        />
        {formError && <p className="text-[11px] font-medium text-rose-600">{formError}</p>}
      </form>

      {/* 一覧 */}
      <div className="space-y-1.5 max-h-80 overflow-y-auto pr-0.5">
        {entries.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400 bg-white rounded-xl border border-dashed border-slate-200">
            まだ登録がありません
          </div>
        ) : (
          entries.map((entry) => {
            const usageCount = usageCountFn(entry);
            const isEditing = editingId === entry.id;
            const isProtectedDefault =
              protectReplenish && (entry.code === 'CLS_REPLENISH' || entry.name === '補充');

            return (
              <div
                key={entry.id}
                className="bg-white rounded-xl border border-slate-200/80 px-3 py-2 text-xs"
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-12 gap-1.5">
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="col-span-7 px-2 py-1 border border-indigo-300 rounded-lg text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        placeholder="名称"
                      />
                      <input
                        type="text"
                        value={editCode}
                        onChange={(e) => setEditCode(e.target.value)}
                        className="col-span-3 px-2 py-1 border border-slate-200 rounded-lg text-[11px] font-mono text-slate-700 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        placeholder="コード"
                      />
                      <input
                        type="number"
                        min={1}
                        value={editOrder}
                        onChange={(e) => setEditOrder(Number(e.target.value) || 1)}
                        className="col-span-2 px-2 py-1 border border-slate-200 rounded-lg text-[11px] text-right text-slate-700 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        title="表示順"
                      />
                    </div>
                    {editError && <p className="text-[11px] text-rose-600 font-medium">{editError}</p>}
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        キャンセル
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveEdit(entry)}
                        className="px-2.5 py-1 text-[11px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Check className="w-3 h-3" />
                        <span>保存</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`px-2 py-0.5 rounded font-bold text-[11px] border whitespace-nowrap ${badgeClass}`}>
                          {entry.name}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400 truncate">
                          {entry.code}
                        </span>
                        <span className="text-[10px] text-slate-400 whitespace-nowrap">
                          使用 {usageCount}件
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEdit(entry)}
                        className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                        title="編集"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isProtectedDefault}
                        onClick={() => onDelete?.(entry, usageCount)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                        title={isProtectedDefault ? '「補充」分類は既定分類のため削除できません' : '削除'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function ItemMasterAdminSection({
  itemMasters,
  itemClassifications,
  itemCategories,
  itemMakers,
  isItemTaxonomyLocalFallback = false,
  onAddItemMaster,
  onUpdateItemMaster,
  onDeleteItemMaster,
  onAddItemClassification,
  onUpdateItemClassification,
  onDeleteItemClassification,
  onAddItemCategory,
  onUpdateItemCategory,
  onDeleteItemCategory,
  onAddItemMaker,
  onUpdateItemMaker,
  onDeleteItemMaker,
  onBulkImportItemMasters,
}: ItemMasterAdminSectionProps) {
  const [innerTab, setInnerTab] = useState<'list' | 'taxonomy'>('list');

  // フィルター状態
  const [searchQuery, setSearchQuery] = useState('');
  const [classificationFilter, setClassificationFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [makerFilter, setMakerFilter] = useState<string>('all');

  // 追加・編集モーダル状態
  const [isItemModalOpen, setIsItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ItemMaster | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formClassificationId, setFormClassificationId] = useState('');
  const [formCategoryId, setFormCategoryId] = useState('');
  const [formMakerId, setFormMakerId] = useState('');
  const [formUnitPrice, setFormUnitPrice] = useState('');
  const [formUnit, setFormUnit] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formError, setFormError] = useState('');

  // CSV / Excel 一括登録モーダル状態
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [duplicateMode, setDuplicateMode] = useState<ItemMasterDuplicateMode>('skip');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [importSummary, setImportSummary] = useState<ParsedItemImportSummary | null>(null);
  const [parseError, setParseError] = useState('');
  const [previewFilter, setPreviewFilter] = useState<'all' | 'error' | 'actionable'>('all');
  const [isParsing, setIsParsing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importResult, setImportResult] = useState<ItemMasterBulkImportResult | null>(null);
  const [importSubmitError, setImportSubmitError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 確認モーダル
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>({
    isOpen: false,
    title: '',
    message: '',
  });

  // フィルタリング済み品名一覧
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return itemMasters.filter((item) => {
      if (!matchesItemClassification(item, classificationFilter, itemClassifications)) return false;
      if (!matchesItemCategory(item, categoryFilter, itemCategories)) return false;
      if (!matchesItemMaker(item, makerFilter, itemMakers)) return false;
      if (q) {
        const hay = [
          item.code,
          item.name,
          item.classificationName,
          item.category,
          item.itemCategoryName,
          item.makerName,
          item.description,
          item.unit,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    itemMasters,
    searchQuery,
    classificationFilter,
    categoryFilter,
    makerFilter,
    itemClassifications,
    itemCategories,
    itemMakers,
  ]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    classificationFilter !== 'all' ||
    categoryFilter !== 'all' ||
    makerFilter !== 'all';

  // duplicateMode 切替時に読み込み済みファイルを自動再解析
  useEffect(() => {
    if (!selectedFile || !isImportModalOpen) return;
    let cancelled = false;
    setIsParsing(true);
    setParseError('');
    parseItemMasterImportFile(
      selectedFile,
      itemMasters,
      itemClassifications,
      itemCategories,
      itemMakers,
      duplicateMode
    )
      .then((summary) => {
        if (!cancelled) {
          setImportSummary(summary);
          if (summary.errorCount > 0) {
            setPreviewFilter('error');
          } else {
            setPreviewFilter('all');
          }
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setImportSummary(null);
          setParseError(err?.message || 'ファイルの読み込みに失敗しました。');
        }
      })
      .finally(() => {
        if (!cancelled) setIsParsing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    selectedFile,
    duplicateMode,
    isImportModalOpen,
    itemMasters,
    itemClassifications,
    itemCategories,
    itemMakers,
  ]);

  const openAddItemModal = () => {
    const defaultCls =
      findTaxonomyMatch(itemClassifications, 'CLS_REPLENISH') || itemClassifications[0];
    setEditingItem(null);
    setFormCode('');
    setFormName('');
    setFormClassificationId(defaultCls?.id || '');
    setFormCategoryId('');
    setFormMakerId('');
    setFormUnitPrice('');
    setFormUnit('');
    setFormDescription('');
    setFormError('');
    setIsItemModalOpen(true);
  };

  const openEditItemModal = (item: ItemMaster) => {
    const matchedCls =
      findTaxonomyMatch(itemClassifications, item.classificationId) ||
      findTaxonomyMatch(itemClassifications, item.classificationCode) ||
      findTaxonomyMatch(itemClassifications, item.classificationName || item.category) ||
      itemClassifications[0];
    const matchedCat =
      findTaxonomyMatch(itemCategories, item.itemCategoryId) ||
      findTaxonomyMatch(itemCategories, item.itemCategoryCode) ||
      findTaxonomyMatch(itemCategories, item.itemCategoryName);
    const matchedMaker =
      findTaxonomyMatch(itemMakers, item.makerId) ||
      findTaxonomyMatch(itemMakers, item.makerCode) ||
      findTaxonomyMatch(itemMakers, item.makerName);

    setEditingItem(item);
    setFormCode(item.code || '');
    setFormName(item.name || '');
    setFormClassificationId(matchedCls?.id || '');
    setFormCategoryId(matchedCat?.id || '');
    setFormMakerId(matchedMaker?.id || '');
    const price = item.defaultUnitPrice ?? item.unitPrice;
    setFormUnitPrice(price !== undefined && price !== null ? String(price) : '');
    setFormUnit(item.unit || '');
    setFormDescription(item.description || '');
    setFormError('');
    setIsItemModalOpen(true);
  };

  const handleSaveItemForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const trimmedName = formName.trim();
    if (!trimmedName) {
      setFormError('品名を入力してください。');
      return;
    }
    const matchedCls =
      itemClassifications.find((c) => c.id === formClassificationId) || itemClassifications[0];
    if (!matchedCls) {
      setFormError('分類を選択してください。');
      return;
    }
    const matchedCat = itemCategories.find((c) => c.id === formCategoryId);
    const matchedMaker = itemMakers.find((m) => m.id === formMakerId);

    const parsedPrice =
      formUnitPrice.trim() !== '' && Number.isFinite(Number(formUnitPrice))
        ? Math.max(0, Number(formUnitPrice))
        : undefined;

    const payload: Omit<ItemMaster, 'id'> = {
      code: formCode.trim(),
      name: trimmedName,
      classificationId: matchedCls.id,
      classificationCode: matchedCls.code,
      classificationName: matchedCls.name,
      itemCategoryId: matchedCat?.id,
      itemCategoryCode: matchedCat?.code,
      itemCategoryName: matchedCat?.name,
      makerId: matchedMaker?.id,
      makerCode: matchedMaker?.code,
      makerName: matchedMaker?.name,
      category: matchedCls.name,
      defaultUnitPrice: parsedPrice,
      unitPrice: parsedPrice,
      unit: formUnit.trim(),
      description: formDescription.trim(),
    };

    if (editingItem) {
      await onUpdateItemMaster?.({ ...editingItem, ...payload });
    } else {
      await onAddItemMaster?.(payload);
    }
    setIsItemModalOpen(false);
  };

  const handleRequestDeleteItem = (item: ItemMaster) => {
    setConfirmModal({
      isOpen: true,
      title: '品名マスターの削除',
      message: `品名「${item.name}」${item.code ? `（品番: ${item.code}）` : ''}を削除しますか？\n過去の申請履歴は保持されますが、今後の新規申請でマスタ選択できなくなります。`,
      type: 'danger',
      confirmText: '削除する',
      onConfirm: () => {
        onDeleteItemMaster?.(item.id);
      },
    });
  };

  const handleOpenImportModal = () => {
    setSelectedFile(null);
    setImportSummary(null);
    setParseError('');
    setImportResult(null);
    setImportSubmitError('');
    setPreviewFilter('all');
    if (fileInputRef.current) fileInputRef.current.value = '';
    setIsImportModalOpen(true);
  };

  const handleSelectImportFile = (file: File | null) => {
    setImportResult(null);
    setImportSubmitError('');
    setParseError('');
    setSelectedFile(file);
    if (!file) {
      setImportSummary(null);
    }
  };

  const handleExecuteBulkImport = async () => {
    if (!importSummary || importSummary.errorCount > 0 || !onBulkImportItemMasters) return;
    setIsImporting(true);
    setImportSubmitError('');
    setImportResult(null);
    try {
      const result = await onBulkImportItemMasters(importSummary.rows, duplicateMode);
      setImportResult(result);
      setSelectedFile(null);
      setImportSummary(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err: any) {
      setImportSubmitError(err?.message || '一括登録の実行に失敗しました。');
    } finally {
      setIsImporting(false);
    }
  };

  const previewRows = useMemo(() => {
    if (!importSummary) return [];
    if (previewFilter === 'error') {
      return importSummary.rows.filter((r) => r.status === 'error');
    }
    if (previewFilter === 'actionable') {
      return importSummary.rows.filter((r) => r.status === 'new' || r.status === 'overwrite');
    }
    return importSummary.rows;
  }, [importSummary, previewFilter]);

  const getClassificationBadgeStyle = (clsName?: string, clsCode?: string) => {
    if (clsCode === 'CLS_REPLENISH' || clsName === '補充') {
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    }
    if (clsCode === 'CLS_ORDER' || clsName === '発注') {
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    }
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6 space-y-5">
      {/* ヘッダー */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <h2 className="text-base font-bold text-slate-800 flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-indigo-600" />
            <span>品名マスター管理 ({itemMasters.length}件)</span>
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            ワークフロー（補充申請・発注申請）で使用する品名および、分類・カテゴリ・メーカーのマスターを管理します。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200/80">
            <button
              type="button"
              onClick={() => setInnerTab('list')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                innerTab === 'list'
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-800'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>品名一覧</span>
            </button>
            <button
              type="button"
              onClick={() => setInnerTab('taxonomy')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                innerTab === 'taxonomy'
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-800'
              }`}
            >
              <Tags className="w-3.5 h-3.5" />
              <span>分類・カテゴリ・メーカー管理</span>
            </button>
          </div>
        </div>
      </div>

      {/* バックエンドAPI未反映時のローカルフォールバック案内 */}
      {isItemTaxonomyLocalFallback && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5 text-xs text-amber-900">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <span className="font-bold">分類・カテゴリ・メーカーAPIのサーバー反映待機中：</span>
            現在、分類・カテゴリ・メーカーの編集内容はこのブラウザに一時保存されています。サーバー側（Antigravity側）に専用APIを反映すると全端末へ自動同期されます。
          </div>
        </div>
      )}

      {/* TAB 1: 品名一覧 */}
      {innerTab === 'list' && (
        <div className="space-y-4">
          {/* 操作バー & 3軸フィルター */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 flex-1">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="品番・品名・メーカーで検索..."
                  className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <select
                value={classificationFilter}
                onChange={(e) => setClassificationFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                aria-label="分類フィルター"
              >
                <option value="all">分類: すべて ({itemMasters.length})</option>
                {itemClassifications.map((c) => {
                  const cnt = itemMasters.filter((m) =>
                    matchesItemClassification(m, c.id, itemClassifications)
                  ).length;
                  return (
                    <option key={c.id} value={c.id}>
                      分類: {c.name} ({cnt})
                    </option>
                  );
                })}
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                aria-label="カテゴリフィルター"
              >
                <option value="all">カテゴリ: すべて</option>
                {itemCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    カテゴリ: {c.name}
                  </option>
                ))}
                <option value="__unset__">カテゴリ: 未設定</option>
              </select>

              <select
                value={makerFilter}
                onChange={(e) => setMakerFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                aria-label="メーカーフィルター"
              >
                <option value="all">メーカー: すべて</option>
                {itemMakers.map((m) => (
                  <option key={m.id} value={m.id}>
                    メーカー: {m.name}
                  </option>
                ))}
                <option value="__unset__">メーカー: 未設定</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setClassificationFilter('all');
                    setCategoryFilter('all');
                    setMakerFilter('all');
                  }}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-semibold rounded-xl transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>絞込解除</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => exportItemMastersToXlsx(filteredItems)}
                className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                title="現在表示中の品名をExcel(.xlsx)形式で出力"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600" />
                <span>Excel出力</span>
              </button>
              <button
                type="button"
                onClick={handleOpenImportModal}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>CSV / Excel 一括登録</span>
              </button>
              <button
                type="button"
                onClick={openAddItemModal}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>新規品名を追加</span>
              </button>
            </div>
          </div>

          <div className="text-[11px] text-slate-500 flex items-center justify-between">
            <span>
              表示中: <strong className="text-slate-800">{filteredItems.length}件</strong> / 全{' '}
              {itemMasters.length}件
            </span>
          </div>

          {/* テーブル */}
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <th className="py-2.5 px-3 whitespace-nowrap">品番</th>
                  <th className="py-2.5 px-3">品名</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">分類</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">カテゴリ</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">メーカー</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">単価</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">単位</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center py-10 text-slate-400">
                      {itemMasters.length === 0
                        ? '登録されている品名マスターはありません。「新規品名を追加」または「CSV / Excel 一括登録」から登録してください。'
                        : '条件に一致する品名がありません。'}
                    </td>
                  </tr>
                ) : (
                  filteredItems.map((item) => {
                    const price = item.defaultUnitPrice ?? item.unitPrice;
                    const clsName = item.classificationName || item.category || '補充';
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-3 font-mono text-slate-600 font-medium whitespace-nowrap">
                          {item.code || '-'}
                        </td>
                        <td className="py-2.5 px-3 min-w-[180px]">
                          <div className="font-bold text-slate-900">{item.name}</div>
                          {item.description && (
                            <div className="text-[11px] text-slate-400 truncate max-w-xs mt-0.5">
                              {item.description}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 font-bold rounded border text-[11px] whitespace-nowrap ${getClassificationBadgeStyle(
                              clsName,
                              item.classificationCode
                            )}`}
                          >
                            {clsName}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {item.itemCategoryName ? (
                            <span className="px-2 py-0.5 bg-sky-50 text-sky-700 font-medium rounded border border-sky-200 text-[11px] whitespace-nowrap">
                              {item.itemCategoryName}
                            </span>
                          ) : (
                            <span className="text-slate-300">-</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {item.makerName ? (
                            <span className="px-2 py-0.5 bg-amber-50 text-amber-800 font-medium rounded border border-amber-200 text-[11px] whitespace-nowrap">
                              {item.makerName}
                            </span>
                          ) : (
                            <span className="text-slate-300">-</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-extrabold text-indigo-900 text-right tabular-nums whitespace-nowrap">
                          {price !== undefined && price !== null
                            ? `¥${Number(price).toLocaleString()}`
                            : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-600 whitespace-nowrap">
                          {item.unit || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditItemModal(item)}
                              className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                              title="編集"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRequestDeleteItem(item)}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                              title="削除"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: 分類・カテゴリ・メーカー管理 */}
      {innerTab === 'taxonomy' && (
        <div className="space-y-4">
          <div className="p-3 bg-indigo-50/70 border border-indigo-100 rounded-xl text-xs text-indigo-900 flex items-start gap-2.5">
            <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              CSV / Excel 一括登録では、ここで登録済みの<strong>分類・カテゴリ・メーカー</strong>のみ受け付けます（未登録の値が含まれる場合はエラー停止します）。一括登録の前に必要なメーカーやカテゴリを追加しておいてください。
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <TaxonomyCard
              title="分類マスター"
              subtitle="補充申請は既定で「補充」のみ表示（「すべて」へ拡張可）。発注申請は最初からすべて表示されます。"
              placeholder="新しい分類名（例: 消耗品）"
              accentClass="bg-emerald-100 text-emerald-700"
              badgeClass="bg-emerald-50 text-emerald-700 border-emerald-200"
              icon={<Layers className="w-4 h-4" />}
              entries={itemClassifications}
              protectReplenish
              usageCountFn={(entry) =>
                itemMasters.filter((m) =>
                  matchesItemClassification(m, entry.id, itemClassifications)
                ).length
              }
              onAdd={onAddItemClassification}
              onUpdate={onUpdateItemClassification}
              onDelete={(entry, usageCount) => {
                setConfirmModal({
                  isOpen: true,
                  title: '分類マスターの削除',
                  message:
                    usageCount > 0
                      ? `分類「${entry.name}」は現在 ${usageCount}件 の品名で使用されています。削除してもよろしいですか？`
                      : `分類「${entry.name}」を削除しますか？`,
                  type: 'danger',
                  confirmText: '削除する',
                  onConfirm: () => {
                    onDeleteItemClassification?.(entry.id);
                  },
                });
              }}
            />

            <TaxonomyCard
              title="カテゴリマスター"
              subtitle="品目の種別（部品・EG・センサー等）を管理します。ピッカーの絞り込みに利用されます。"
              placeholder="新しいカテゴリ名（例: 基板）"
              accentClass="bg-sky-100 text-sky-700"
              badgeClass="bg-sky-50 text-sky-700 border-sky-200"
              icon={<Tags className="w-4 h-4" />}
              entries={itemCategories}
              usageCountFn={(entry) =>
                itemMasters.filter((m) => matchesItemCategory(m, entry.id, itemCategories)).length
              }
              onAdd={onAddItemCategory}
              onUpdate={onUpdateItemCategory}
              onDelete={(entry, usageCount) => {
                setConfirmModal({
                  isOpen: true,
                  title: 'カテゴリマスターの削除',
                  message:
                    usageCount > 0
                      ? `カテゴリ「${entry.name}」は現在 ${usageCount}件 の品名で使用されています。削除してもよろしいですか？`
                      : `カテゴリ「${entry.name}」を削除しますか？`,
                  type: 'danger',
                  confirmText: '削除する',
                  onConfirm: () => {
                    onDeleteItemCategory?.(entry.id);
                  },
                });
              }}
            />

            <TaxonomyCard
              title="メーカーマスター"
              subtitle="取扱メーカーを管理します。CSV/Excel一括登録やピッカー絞り込みの基準になります。"
              placeholder="新しいメーカー名（例: オムロン）"
              accentClass="bg-amber-100 text-amber-700"
              badgeClass="bg-amber-50 text-amber-800 border-amber-200"
              icon={<Factory className="w-4 h-4" />}
              entries={itemMakers}
              usageCountFn={(entry) =>
                itemMasters.filter((m) => matchesItemMaker(m, entry.id, itemMakers)).length
              }
              onAdd={onAddItemMaker}
              onUpdate={onUpdateItemMaker}
              onDelete={(entry, usageCount) => {
                setConfirmModal({
                  isOpen: true,
                  title: 'メーカーマスターの削除',
                  message:
                    usageCount > 0
                      ? `メーカー「${entry.name}」は現在 ${usageCount}件 の品名で使用されています。削除してもよろしいですか？`
                      : `メーカー「${entry.name}」を削除しますか？`,
                  type: 'danger',
                  confirmText: '削除する',
                  onConfirm: () => {
                    onDeleteItemMaker?.(entry.id);
                  },
                });
              }}
            />
          </div>
        </div>
      )}

      {/* 品名 追加・編集モーダル */}
      {isItemModalOpen && (
        <div
          onClick={() => setIsItemModalOpen(false)}
          className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto border border-slate-200"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50">
              <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-indigo-600" />
                <span>{editingItem ? '品名マスターを編集' : '新規品名マスターを追加'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsItemModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200/70 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveItemForm} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-4">
                  <label className="block font-bold text-slate-700 mb-1">品番</label>
                  <input
                    type="text"
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    placeholder="例: 16010140"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="sm:col-span-8">
                  <label className="block font-bold text-slate-700 mb-1">
                    品名 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="例: 光電センサー E3Z-T61"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    分類 <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formClassificationId}
                    onChange={(e) => setFormClassificationId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {itemClassifications.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">カテゴリ</label>
                  <select
                    value={formCategoryId}
                    onChange={(e) => setFormCategoryId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="">（未設定）</option>
                    {itemCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">メーカー</label>
                  <select
                    value={formMakerId}
                    onChange={(e) => setFormMakerId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="">（未設定）</option>
                    {itemMakers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">標準単価（円）</label>
                  <input
                    type="number"
                    min={0}
                    value={formUnitPrice}
                    onChange={(e) => setFormUnitPrice(e.target.value)}
                    placeholder="例: 2100"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-right font-bold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">単位</label>
                  <input
                    type="text"
                    value={formUnit}
                    onChange={(e) => setFormUnit(e.target.value)}
                    placeholder="例: 個 / 台 / 本 / 式"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">備考・仕様</label>
                <textarea
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  rows={2}
                  placeholder="型式補足・用途メモなど（任意）"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
                />
              </div>

              {formError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 font-medium">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsItemModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs cursor-pointer"
                >
                  {editingItem ? '変更を保存' : '品名を登録'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV / Excel 一括登録モーダル */}
      {isImportModalOpen && (
        <div
          onClick={() => !isImporting && setIsImportModalOpen(false)}
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200"
          >
            {/* モーダルヘッダー */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50 shrink-0">
              <div>
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  <span>品名マスター CSV / Excel 一括登録</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  未登録の分類・カテゴリ・メーカーが含まれる場合はエラー停止し、登録をブロックします。
                </p>
              </div>
              <button
                type="button"
                disabled={isImporting}
                onClick={() => setIsImportModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200/70 rounded-lg cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* モーダル本文 */}
            <div className="p-5 space-y-5 overflow-y-auto flex-1 text-xs">
              {/* Step 1: テンプレート */}
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200/80 space-y-2.5">
                <div className="font-bold text-slate-800">
                  1. テンプレートをダウンロード（列構成: 品番 / 品名 / 分類 / カテゴリ / メーカー / 単価 / 単位 / 備考）
                </div>
                <p className="text-[11px] text-slate-500">
                  Excel テンプレートの2シート目には、現在登録済みの「分類・カテゴリ・メーカー」一覧が自動出力されます。
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadItemMasterTemplateXlsx(
                        itemClassifications,
                        itemCategories,
                        itemMakers
                      )
                    }
                    className="px-3.5 py-1.5 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Excel (.xlsx) テンプレート</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadItemMasterTemplateCsv(
                        itemClassifications,
                        itemCategories,
                        itemMakers
                      )
                    }
                    className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV テンプレート</span>
                  </button>
                </div>
              </div>

              {/* Step 2: 重複時の動作選択 */}
              <div className="space-y-2">
                <div className="font-bold text-slate-800">
                  2. 既存品名と重複した場合の動作（品番一致、品番空欄時は品名一致で判定）
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label
                    className={`p-3 rounded-xl border cursor-pointer transition-colors flex items-start gap-2.5 ${
                      duplicateMode === 'skip'
                        ? 'bg-indigo-50/70 border-indigo-400 ring-1 ring-indigo-300'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="duplicateMode"
                      value="skip"
                      checked={duplicateMode === 'skip'}
                      onChange={() => setDuplicateMode('skip')}
                      className="mt-0.5 accent-indigo-600"
                    />
                    <div>
                      <div className="font-bold text-slate-800">重複はスキップ</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        既に登録済みの品番・品名は変更せず、新規品名のみ追加します。
                      </div>
                    </div>
                  </label>

                  <label
                    className={`p-3 rounded-xl border cursor-pointer transition-colors flex items-start gap-2.5 ${
                      duplicateMode === 'overwrite'
                        ? 'bg-indigo-50/70 border-indigo-400 ring-1 ring-indigo-300'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="duplicateMode"
                      value="overwrite"
                      checked={duplicateMode === 'overwrite'}
                      onChange={() => setDuplicateMode('overwrite')}
                      className="mt-0.5 accent-indigo-600"
                    />
                    <div>
                      <div className="font-bold text-slate-800">重複は上書き更新</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        既存品名の分類・カテゴリ・メーカー・単価等をファイル内容で上書きします。
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {/* Step 3: ファイル選択 */}
              <div className="space-y-2">
                <div className="font-bold text-slate-800">
                  3. CSV または Excel ファイル（.xlsx / .xls / .csv）を選択
                </div>
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/30 rounded-xl p-5 text-center cursor-pointer transition-colors"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => handleSelectImportFile(e.target.files?.[0] || null)}
                  />
                  <Upload className="w-6 h-6 text-indigo-500 mx-auto mb-1.5" />
                  <div className="font-bold text-slate-700">
                    {selectedFile ? selectedFile.name : 'クリックしてファイルを選択'}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    対応形式: Excel (.xlsx, .xls) / CSV (UTF-8, Shift-JIS)
                  </div>
                </div>
              </div>

              {/* 読み込み中 / パースエラー */}
              {isParsing && (
                <div className="flex items-center justify-center gap-2 py-4 text-indigo-600 font-bold">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>ファイルを検証中...</span>
                </div>
              )}

              {parseError && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="font-medium">{parseError}</div>
                </div>
              )}

              {importSubmitError && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="font-medium">{importSubmitError}</div>
                </div>
              )}

              {/* 実行完了バナー */}
              {importResult && (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 space-y-1">
                  <div className="font-bold flex items-center gap-2 text-sm">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>品名マスターの一括登録が完了しました</span>
                  </div>
                  <div className="text-xs text-emerald-800 pl-6">
                    新規追加: <strong>{importResult.insertedCount}件</strong> ／ 上書き更新:{' '}
                    <strong>{importResult.updatedCount}件</strong> ／ スキップ:{' '}
                    <strong>{importResult.skippedCount}件</strong>
                    {importResult.isFallback && (
                      <span className="ml-2 text-[11px] text-emerald-700">
                        （既存API経由で逐次反映済み）
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* プレビュー結果 */}
              {importSummary && (
                <div className="space-y-3">
                  {/* KPI 集計 */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                      <div className="text-[11px] font-bold text-emerald-700">新規登録</div>
                      <div className="text-lg font-black text-emerald-900 tabular-nums">
                        {importSummary.newCount}件
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
                      <div className="text-[11px] font-bold text-indigo-700">上書き更新</div>
                      <div className="text-lg font-black text-indigo-900 tabular-nums">
                        {importSummary.overwriteCount}件
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-100 border border-slate-200">
                      <div className="text-[11px] font-bold text-slate-600">重複スキップ</div>
                      <div className="text-lg font-black text-slate-800 tabular-nums">
                        {importSummary.skipCount}件
                      </div>
                    </div>
                    <div
                      className={`p-3 rounded-xl border ${
                        importSummary.errorCount > 0
                          ? 'bg-rose-50 border-rose-300'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div
                        className={`text-[11px] font-bold ${
                          importSummary.errorCount > 0 ? 'text-rose-700' : 'text-slate-500'
                        }`}
                      >
                        エラー（停止）
                      </div>
                      <div
                        className={`text-lg font-black tabular-nums ${
                          importSummary.errorCount > 0 ? 'text-rose-700' : 'text-slate-400'
                        }`}
                      >
                        {importSummary.errorCount}件
                      </div>
                    </div>
                  </div>

                  {/* エラー停止警告 */}
                  {importSummary.errorCount > 0 && (
                    <div className="p-3.5 bg-rose-50 border border-rose-300 rounded-xl text-rose-900 space-y-1.5">
                      <div className="font-bold flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>
                          {importSummary.errorCount}件のエラーが見つかったため、一括登録を停止しています。
                        </span>
                      </div>
                      <p className="text-[11px] text-rose-800 pl-6">
                        未登録の分類・カテゴリ・メーカーは「分類・カテゴリ・メーカー管理」タブで先に追加するか、ファイルを修正してから再度読み込んでください。
                      </p>
                    </div>
                  )}

                  {/* プレビュー表示切替 */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex bg-slate-100 p-0.5 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('all')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                          previewFilter === 'all'
                            ? 'bg-white text-slate-800 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-700'
                        }`}
                      >
                        すべて ({importSummary.rows.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('actionable')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                          previewFilter === 'actionable'
                            ? 'bg-white text-indigo-700 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-700'
                        }`}
                      >
                        登録・更新 ({importSummary.newCount + importSummary.overwriteCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewFilter('error')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                          previewFilter === 'error'
                            ? 'bg-white text-rose-700 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-700'
                        }`}
                      >
                        エラーのみ ({importSummary.errorCount})
                      </button>
                    </div>
                  </div>

                  {/* プレビューテーブル */}
                  <div className="overflow-x-auto max-h-64 border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-[11px]">
                      <thead className="sticky top-0 bg-slate-100 text-slate-600 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-2.5 whitespace-nowrap">行</th>
                          <th className="py-2 px-2.5 whitespace-nowrap">判定</th>
                          <th className="py-2 px-2.5 whitespace-nowrap">品番</th>
                          <th className="py-2 px-2.5">品名</th>
                          <th className="py-2 px-2.5 whitespace-nowrap">分類</th>
                          <th className="py-2 px-2.5 whitespace-nowrap">カテゴリ</th>
                          <th className="py-2 px-2.5 whitespace-nowrap">メーカー</th>
                          <th className="py-2 px-2.5 text-right whitespace-nowrap">単価</th>
                          <th className="py-2 px-2.5">内容 / エラー詳細</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {previewRows.map((row) => (
                          <tr
                            key={row.rowNumber}
                            className={row.status === 'error' ? 'bg-rose-50/70' : 'bg-white'}
                          >
                            <td className="py-2 px-2.5 font-mono text-slate-500 whitespace-nowrap">
                              {row.rowNumber}
                            </td>
                            <td className="py-2 px-2.5 whitespace-nowrap">
                              {row.status === 'new' && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                                  新規
                                </span>
                              )}
                              {row.status === 'overwrite' && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold">
                                  上書き
                                </span>
                              )}
                              {row.status === 'skip' && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 font-bold">
                                  スキップ
                                </span>
                              )}
                              {row.status === 'error' && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold">
                                  エラー
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2.5 font-mono text-slate-600 whitespace-nowrap">
                              {row.raw.code || '-'}
                            </td>
                            <td className="py-2 px-2.5 font-bold text-slate-800">
                              {row.raw.name || '-'}
                            </td>
                            <td className="py-2 px-2.5 whitespace-nowrap">
                              {row.raw.classification || '-'}
                            </td>
                            <td className="py-2 px-2.5 whitespace-nowrap">
                              {row.raw.itemCategory || '-'}
                            </td>
                            <td className="py-2 px-2.5 whitespace-nowrap">
                              {row.raw.maker || '-'}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono whitespace-nowrap">
                              {row.raw.unitPrice || '-'}
                            </td>
                            <td className="py-2 px-2.5">
                              {row.errors.length > 0 ? (
                                <ul className="space-y-0.5 text-rose-700 font-medium">
                                  {row.errors.map((err, idx) => (
                                    <li key={idx}>• {err}</li>
                                  ))}
                                </ul>
                              ) : row.status === 'skip' ? (
                                <span className="text-slate-500">既存一致のためスキップ</span>
                              ) : row.status === 'overwrite' ? (
                                <span className="text-indigo-700">既存レコードを上書き更新</span>
                              ) : (
                                <span className="text-emerald-700">新規登録対象</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* モーダルフッター */}
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-100 bg-slate-50 shrink-0">
              <div className="text-[11px] text-slate-500">
                {importSummary
                  ? importSummary.errorCount > 0
                    ? 'エラー行を解消すると一括登録ボタンが有効になります。'
                    : `実行対象: 新規 ${importSummary.newCount}件 / 上書き ${importSummary.overwriteCount}件`
                  : 'ファイルを選択すると登録前の検証プレビューが表示されます。'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => setIsImportModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl cursor-pointer disabled:opacity-40"
                >
                  閉じる
                </button>
                <button
                  type="button"
                  disabled={
                    isImporting ||
                    isParsing ||
                    !importSummary ||
                    importSummary.errorCount > 0 ||
                    importSummary.newCount + importSummary.overwriteCount === 0
                  }
                  onClick={handleExecuteBulkImport}
                  className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {isImporting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>一括登録中...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {importSummary && importSummary.errorCount > 0
                          ? 'エラーがあるため登録できません'
                          : '一括登録を実行'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        {...confirmModal}
        onClose={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}

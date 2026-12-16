import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Search,
  ShoppingBag,
  Check,
  RotateCcw,
  Layers,
  Tags,
  Factory,
  CheckSquare,
  Square,
  Sparkles,
} from 'lucide-react';
import {
  ApplicationType,
  ItemCategoryMaster,
  ItemClassificationMaster,
  ItemMakerMaster,
  ItemMaster,
} from '../../types';
import {
  findTaxonomyMatch,
  isReplenishmentItem,
  ITEM_TAXONOMY_UPDATED_EVENT,
  loadCachedItemTaxonomy,
  matchesItemCategory,
  matchesItemClassification,
  matchesItemMaker,
} from '../../utils/itemMasterTaxonomy';

interface ItemMasterPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  applicationType: ApplicationType;
  mode: 'single' | 'multi';
  itemMasters: ItemMaster[];
  onSelectSingle: (item: ItemMaster) => void;
  onSelectMultiple: (items: ItemMaster[]) => void;
  initialSelectedNames?: string[];
}

export function ItemMasterPickerModal({
  isOpen,
  onClose,
  applicationType,
  mode,
  itemMasters,
  onSelectSingle,
  onSelectMultiple,
  initialSelectedNames = [],
}: ItemMasterPickerModalProps) {
  const [taxonomy, setTaxonomy] = useState(() => loadCachedItemTaxonomy());
  const [searchQuery, setSearchQuery] = useState('');
  const [classificationFilter, setClassificationFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [makerFilter, setMakerFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // タクソノミー更新イベントを購読（管理画面更新を即時反映）
  useEffect(() => {
    const sync = () => setTaxonomy(loadCachedItemTaxonomy());
    window.addEventListener(ITEM_TAXONOMY_UPDATED_EVENT, sync);
    return () => window.removeEventListener(ITEM_TAXONOMY_UPDATED_EVENT, sync);
  }, []);

  // マスター定義に、品名レコード側の追加名称も補完統合
  const classifications = useMemo<ItemClassificationMaster[]>(() => {
    const list = [...taxonomy.classifications];
    for (const item of itemMasters) {
      const name = (item.classificationName || item.category || '').trim();
      if (name && !findTaxonomyMatch(list, name)) {
        list.push({
          id: item.classificationId || `cls_extra_${name}`,
          code: item.classificationCode || name,
          name,
          order: 999,
        });
      }
    }
    return list;
  }, [taxonomy.classifications, itemMasters]);

  const categories = useMemo<ItemCategoryMaster[]>(() => {
    const list = [...taxonomy.categories];
    for (const item of itemMasters) {
      const name = (item.itemCategoryName || '').trim();
      if (name && !findTaxonomyMatch(list, name)) {
        list.push({
          id: item.itemCategoryId || `cat_extra_${name}`,
          code: item.itemCategoryCode || name,
          name,
          order: 999,
        });
      }
    }
    return list;
  }, [taxonomy.categories, itemMasters]);

  const makers = useMemo<ItemMakerMaster[]>(() => {
    const list = [...taxonomy.makers];
    for (const item of itemMasters) {
      const name = (item.makerName || '').trim();
      if (name && !findTaxonomyMatch(list, name)) {
        list.push({
          id: item.makerId || `mkr_extra_${name}`,
          code: item.makerCode || name,
          name,
          order: 999,
        });
      }
    }
    return list;
  }, [taxonomy.makers, itemMasters]);

  const replenishMaster = useMemo(
    () =>
      findTaxonomyMatch(classifications, 'CLS_REPLENISH') ||
      findTaxonomyMatch(classifications, '補充'),
    [classifications]
  );

  // モーダルオープン時の初期化
  // 補充申請(inventory_issue): 最初は「補充」のみ表示（「すべて」へ拡張可能）
  // 発注申請(purchase_order): 最初から「すべて（補充・発注その他すべて）」表示
  useEffect(() => {
    if (!isOpen) return;
    setTaxonomy(loadCachedItemTaxonomy());
    setSearchQuery('');
    setCategoryFilter('all');
    setMakerFilter('all');
    setSelectedIds([]);
    if (applicationType === 'inventory_issue') {
      setClassificationFilter(replenishMaster?.id || 'CLS_REPLENISH');
    } else {
      setClassificationFilter('all');
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, applicationType, replenishMaster?.id]);

  // 件数カウント（分類ごと）
  const replenishCount = useMemo(
    () => itemMasters.filter((m) => isReplenishmentItem(m, classifications)).length,
    [itemMasters, classifications]
  );

  // 絞り込み済み候補一覧
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return itemMasters.filter((item) => {
      if (classificationFilter !== 'all') {
        if (
          replenishMaster &&
          (classificationFilter === replenishMaster.id ||
            classificationFilter === 'CLS_REPLENISH')
        ) {
          if (!isReplenishmentItem(item, classifications)) return false;
        } else if (!matchesItemClassification(item, classificationFilter, classifications)) {
          return false;
        }
      }
      if (!matchesItemCategory(item, categoryFilter, categories)) return false;
      if (!matchesItemMaker(item, makerFilter, makers)) return false;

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
    classificationFilter,
    categoryFilter,
    makerFilter,
    searchQuery,
    classifications,
    categories,
    makers,
    replenishMaster,
  ]);

  if (!isOpen) return null;

  const isInventoryIssue = applicationType === 'inventory_issue';
  const isShowingReplenishOnly =
    classificationFilter !== 'all' &&
    (classificationFilter === 'CLS_REPLENISH' ||
      classificationFilter === replenishMaster?.id);

  const toggleSelectItem = (item: ItemMaster) => {
    if (mode === 'single') {
      onSelectSingle(item);
      onClose();
      return;
    }
    setSelectedIds((prev) =>
      prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id]
    );
  };

  const handleConfirmMultiple = () => {
    if (selectedIds.length === 0) return;
    const map = new Map(itemMasters.map((m) => [m.id, m]));
    const ordered = selectedIds
      .map((id) => map.get(id))
      .filter((x): x is ItemMaster => Boolean(x));
    if (ordered.length > 0) {
      onSelectMultiple(ordered);
    }
    onClose();
  };

  const getClassificationBadgeStyle = (clsName?: string, clsCode?: string) => {
    if (clsCode === 'CLS_REPLENISH' || clsName === '補充') {
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    }
    if (clsCode === 'CLS_ORDER' || clsName === '発注') {
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    }
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  const hasSubFilters =
    searchQuery.trim() !== '' || categoryFilter !== 'all' || makerFilter !== 'all';

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-slate-900/55 backdrop-blur-xs z-[70] flex items-center justify-center p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden border border-slate-200"
      >
        {/* ヘッダー */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 bg-slate-50 shrink-0">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-800 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-indigo-600" />
              <span>
                {mode === 'multi'
                  ? '品名マスターから複数追加'
                  : '品名マスターから選択'}
              </span>
              <span
                className={`px-2 py-0.5 text-[11px] font-bold rounded border whitespace-nowrap ${
                  isInventoryIssue
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                }`}
              >
                {isInventoryIssue ? '補充申請' : '発注申請'}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isInventoryIssue
                ? '初期表示は「補充」分類のみです。「すべて」へ切り替えると発注品やその他の品名も選択できます。'
                : '補充・発注・その他すべての登録品名から選択できます。分類・カテゴリ・メーカーで絞り込めます。'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200/70 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* フィルターバー */}
        <div className="px-5 py-3.5 border-b border-slate-100 bg-white space-y-3 shrink-0">
          {/* 分類クイック切替 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1 mr-1">
              <Layers className="w-3.5 h-3.5 text-slate-400" />
              <span>分類:</span>
            </span>

            {isInventoryIssue && replenishMaster && (
              <button
                type="button"
                onClick={() => setClassificationFilter(replenishMaster.id)}
                className={`px-3 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                  isShowingReplenishOnly
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
                }`}
              >
                補充のみ ({replenishCount})
              </button>
            )}

            <button
              type="button"
              onClick={() => setClassificationFilter('all')}
              className={`px-3 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                classificationFilter === 'all'
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
              }`}
            >
              {isInventoryIssue && <Sparkles className="w-3 h-3" />}
              <span>
                {isInventoryIssue
                  ? `すべてに拡張 (${itemMasters.length})`
                  : `すべて (${itemMasters.length})`}
              </span>
            </button>

            {classifications.map((cls) => {
              if (isInventoryIssue && replenishMaster && cls.id === replenishMaster.id) {
                return null;
              }
              const cnt = itemMasters.filter((m) =>
                matchesItemClassification(m, cls.id, classifications)
              ).length;
              const active = classificationFilter === cls.id;
              return (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => setClassificationFilter(cls.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-slate-800 text-white border-slate-800 shadow-2xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {cls.name} ({cnt})
                </button>
              );
            })}
          </div>

          {/* キーワード・カテゴリ・メーカー絞込 */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <div className="sm:col-span-6 relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="品番・品名・メーカー・備考で検索..."
                className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="sm:col-span-3 relative">
              <Tags className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full pl-8 pr-2 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                aria-label="カテゴリ絞り込み"
              >
                <option value="all">カテゴリ: すべて</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="__unset__">（未設定）</option>
              </select>
            </div>

            <div className="sm:col-span-3 relative">
              <Factory className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={makerFilter}
                onChange={(e) => setMakerFilter(e.target.value)}
                className="w-full pl-8 pr-2 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                aria-label="メーカー絞り込み"
              >
                <option value="all">メーカー: すべて</option>
                {makers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
                <option value="__unset__">（未設定）</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>
              該当: <strong className="text-slate-800">{filteredItems.length}件</strong>
              {isShowingReplenishOnly && (
                <span className="ml-2 text-emerald-700 font-semibold">
                  （「補充」分類のみ表示中）
                </span>
              )}
            </span>
            {hasSubFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setCategoryFilter('all');
                  setMakerFilter('all');
                }}
                className="text-indigo-600 hover:underline font-bold flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>検索・絞込をクリア</span>
              </button>
            )}
          </div>
        </div>

        {/* 候補リスト */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filteredItems.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-3">
              <div className="text-xs text-slate-500 font-medium">
                条件に一致する品名が見つかりませんでした。
              </div>
              {isShowingReplenishOnly && itemMasters.length > replenishCount && (
                <button
                  type="button"
                  onClick={() => setClassificationFilter('all')}
                  className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs rounded-xl border border-indigo-200 transition-colors cursor-pointer"
                >
                  「すべて」に拡張して発注品・その他も検索する（全 {itemMasters.length}件）
                </button>
              )}
            </div>
          ) : (
            filteredItems.map((item) => {
              const price = item.defaultUnitPrice ?? item.unitPrice;
              const clsName = item.classificationName || item.category || '補充';
              const isSelected = selectedIds.includes(item.id);
              const isAlreadyInSlip = initialSelectedNames.includes(item.name);

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleSelectItem(item)}
                  className={`w-full text-left px-5 py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-50/80 hover:bg-indigo-50'
                      : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {mode === 'multi' && (
                      <span className="mt-0.5 shrink-0">
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-indigo-600" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-300" />
                        )}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        {item.code && (
                          <span className="font-mono text-[11px] font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                            {item.code}
                          </span>
                        )}
                        <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                          {item.name}
                        </span>
                        {isAlreadyInSlip && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-slate-100 text-slate-500 rounded whitespace-nowrap">
                            明細に追加済
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold rounded border whitespace-nowrap ${getClassificationBadgeStyle(
                            clsName,
                            item.classificationCode
                          )}`}
                        >
                          {clsName}
                        </span>
                        {item.itemCategoryName && (
                          <span className="px-2 py-0.5 text-[10px] font-semibold rounded border bg-sky-50 text-sky-700 border-sky-200 whitespace-nowrap">
                            {item.itemCategoryName}
                          </span>
                        )}
                        {item.makerName && (
                          <span className="px-2 py-0.5 text-[10px] font-semibold rounded border bg-amber-50 text-amber-800 border-amber-200 whitespace-nowrap">
                            {item.makerName}
                          </span>
                        )}
                        {item.description && (
                          <span className="text-[11px] text-slate-400 truncate max-w-sm">
                            {item.description}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-xs sm:text-sm font-extrabold text-indigo-900 tabular-nums whitespace-nowrap">
                      {price !== undefined && price !== null
                        ? `¥${Number(price).toLocaleString()}`
                        : '-'}
                    </div>
                    {item.unit && (
                      <div className="text-[10px] text-slate-400 whitespace-nowrap">
                        / {item.unit}
                      </div>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* フッター */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-slate-100 bg-slate-50 shrink-0">
          <div className="text-[11px] text-slate-500">
            {mode === 'multi'
              ? `${selectedIds.length}件 選択中（複数チェックしてまとめて明細へ追加できます）`
              : '行をクリックすると、この明細行へ品番・品名・単価を自動入力します。'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-xl cursor-pointer whitespace-nowrap"
            >
              キャンセル
            </button>
            {mode === 'multi' && (
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={handleConfirmMultiple}
                className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                <span>選択した {selectedIds.length}件 を明細へ追加</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

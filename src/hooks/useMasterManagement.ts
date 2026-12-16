import { useState, useCallback, useEffect, useRef } from 'react';
import { API_BASE_URL, getAuthToken } from '../config/api';
import {
  OfficeMaster,
  DivisionMaster,
  PositionMaster,
  ItemMaster,
  ItemClassificationMaster,
  ItemCategoryMaster,
  ItemMakerMaster,
  ItemMasterDuplicateMode,
  ItemMasterBulkImportResult,
  ApprovalFlowRule,
} from '../types';
import {
  DEFAULT_ITEM_CATEGORIES,
  DEFAULT_ITEM_CLASSIFICATIONS,
  loadCachedItemTaxonomy,
  normalizeItemMasterRecord,
  ParsedItemImportRow,
  saveCachedItemTaxonomy,
} from '../utils/itemMasterTaxonomy';

export interface UseMasterManagementOptions {
  onRecordError?: (source: string, msg: string) => void;
  onClearError?: (source: string) => void;
  showMasterErrorModal?: (title: string, errorMsg: string) => void;
}

export function useMasterManagement(
  optionsOrOnRecordError?: UseMasterManagementOptions | ((source: string, msg: string) => void),
  onClearErrorArg?: (source: string) => void,
  showMasterErrorModalArg?: (title: string, errorMsg: string) => void
) {
  let onRecordError: ((source: string, msg: string) => void) | undefined;
  let onClearError: ((source: string) => void) | undefined;
  let showMasterErrorModal: ((title: string, errorMsg: string) => void) | undefined;

  if (typeof optionsOrOnRecordError === 'object' && optionsOrOnRecordError !== null) {
    onRecordError = optionsOrOnRecordError.onRecordError;
    onClearError = optionsOrOnRecordError.onClearError;
    showMasterErrorModal = optionsOrOnRecordError.showMasterErrorModal;
  } else if (typeof optionsOrOnRecordError === 'function') {
    onRecordError = optionsOrOnRecordError;
    onClearError = onClearErrorArg;
    showMasterErrorModal = showMasterErrorModalArg;
  }

  const onRecordErrorRef = useRef(onRecordError);
  const onClearErrorRef = useRef(onClearError);
  const showMasterErrorModalRef = useRef(showMasterErrorModal);
  useEffect(() => {
    onRecordErrorRef.current = onRecordError;
    onClearErrorRef.current = onClearError;
    showMasterErrorModalRef.current = showMasterErrorModal;
  });

  const [offices, setOffices] = useState<OfficeMaster[]>([]);
  const [divisions, setDivisions] = useState<DivisionMaster[]>([]);
  const [positions, setPositions] = useState<PositionMaster[]>([]);
  const [approvalFlows, setApprovalFlows] = useState<ApprovalFlowRule[]>([]);
  const [itemMasters, setItemMasters] = useState<ItemMaster[]>([]);
  const initialTaxonomy = loadCachedItemTaxonomy();
  const [itemClassifications, setItemClassifications] = useState<ItemClassificationMaster[]>(
    initialTaxonomy.classifications
  );
  const [itemCategories, setItemCategories] = useState<ItemCategoryMaster[]>(
    initialTaxonomy.categories
  );
  const [itemMakers, setItemMakers] = useState<ItemMakerMaster[]>(initialTaxonomy.makers);
  const [isItemTaxonomyLocalFallback, setIsItemTaxonomyLocalFallback] = useState(false);

  const itemClassificationsRef = useRef(itemClassifications);
  const itemCategoriesRef = useRef(itemCategories);
  const itemMakersRef = useRef(itemMakers);
  useEffect(() => {
    itemClassificationsRef.current = itemClassifications;
  }, [itemClassifications]);
  useEffect(() => {
    itemCategoriesRef.current = itemCategories;
  }, [itemCategories]);
  useEffect(() => {
    itemMakersRef.current = itemMakers;
  }, [itemMakers]);

  const isFetchingRef = useRef(false);

  const getMasterErrorMessage = async (response: Response): Promise<string> => {
    try {
      const data = await response.json();
      return data.error || data.message || `HTTP ${response.status}`;
    } catch (_) {
      try {
        const text = await response.text();
        return text || `HTTP ${response.status}`;
      } catch (_) {
        return `HTTP ${response.status}`;
      }
    }
  };

  const refetchMasters = useCallback(async () => {
    if (!getAuthToken()) return;
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;

    const parseError = async (res: Response, label: string) => {
      let msg = `${label}取得エラー (HTTP ${res.status})`;
      try {
        const clone = res.clone();
        const errData = await clone.json();
        if (errData && errData.error) {
          return `${msg}: ${errData.error}${errData.details ? ' (' + errData.details + ')' : ''}`;
        }
      } catch (_) {}
      try {
        const errText = await res.text();
        if (errText) {
          return `${msg}: ${errText.slice(0, 150)}`;
        }
      } catch (_) {}
      return msg;
    };

    try {
      // 拠点マスタ
      try {
        const offRes = await fetch(`${API_BASE_URL}/masters/offices`);
        if (offRes.ok) {
          const data = await offRes.json();
          if (Array.isArray(data)) {
            setOffices(data);
            onClearErrorRef.current?.('offices');
          }
        } else {
          const errMsg = await parseError(offRes, '拠点マスタ');
          onRecordErrorRef.current?.('offices', errMsg);
        }
      } catch (e: any) {
        onRecordErrorRef.current?.('offices', '拠点マスタ接続エラー: ' + e.message);
      }

      // 部署マスタ
      try {
        const divRes = await fetch(`${API_BASE_URL}/masters/divisions`);
        if (divRes.ok) {
          const data = await divRes.json();
          if (Array.isArray(data)) {
            setDivisions(data);
            onClearErrorRef.current?.('divisions');
          }
        } else {
          const errMsg = await parseError(divRes, '部署マスタ');
          onRecordErrorRef.current?.('divisions', errMsg);
        }
      } catch (e: any) {
        onRecordErrorRef.current?.('divisions', '部署マスタ接続エラー: ' + e.message);
      }

      // 役職マスタ
      try {
        const posRes = await fetch(`${API_BASE_URL}/masters/positions`);
        if (posRes.ok) {
          const data = await posRes.json();
          if (Array.isArray(data)) {
            setPositions(data.filter((p: any) => p && p.name !== '一般'));
            onClearErrorRef.current?.('positions');
          }
        } else {
          const errMsg = await parseError(posRes, '役職マスタ');
          onRecordErrorRef.current?.('positions', errMsg);
        }
      } catch (e: any) {
        onRecordErrorRef.current?.('positions', '役職マスタ接続エラー: ' + e.message);
      }

      // 品名分類・カテゴリ・メーカーマスタ（バックエンド未反映404時はローカルフォールバックで安全稼働）
      let latestClassifications = itemClassificationsRef.current;
      let latestCategories = itemCategoriesRef.current;
      let latestMakers = itemMakersRef.current;
      let taxonomyFallback = false;

      const fetchSubMaster = async <T extends { id: string; code: string; name: string; order: number }>(
        endpoint: string,
        fallbackList: T[]
      ): Promise<{ list: T[]; isFallback: boolean }> => {
        try {
          const res = await fetch(`${API_BASE_URL}/masters/${endpoint}`);
          if (res.status === 404) {
            return { list: fallbackList, isFallback: true };
          }
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data)) {
              const sorted = [...data]
                .filter((x) => x && typeof x.name === 'string' && x.name.trim())
                .sort((a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999));
              return { list: sorted as T[], isFallback: false };
            }
          }
        } catch {
          // 接続エラー時も安全にフォールバック
        }
        return { list: fallbackList, isFallback: true };
      };

      const cachedTax = loadCachedItemTaxonomy();
      const [clsRes, catRes, mkrRes] = await Promise.all([
        fetchSubMaster<ItemClassificationMaster>(
          'item-classifications',
          cachedTax.classifications.length > 0
            ? cachedTax.classifications
            : DEFAULT_ITEM_CLASSIFICATIONS
        ),
        fetchSubMaster<ItemCategoryMaster>(
          'item-categories',
          cachedTax.categories.length > 0 ? cachedTax.categories : DEFAULT_ITEM_CATEGORIES
        ),
        fetchSubMaster<ItemMakerMaster>('item-makers', cachedTax.makers),
      ]);

      latestClassifications =
        clsRes.list.length > 0 ? clsRes.list : DEFAULT_ITEM_CLASSIFICATIONS;
      latestCategories = catRes.list;
      latestMakers = mkrRes.list;
      taxonomyFallback = clsRes.isFallback || catRes.isFallback || mkrRes.isFallback;

      setItemClassifications(latestClassifications);
      setItemCategories(latestCategories);
      setItemMakers(latestMakers);
      setIsItemTaxonomyLocalFallback(taxonomyFallback);
      itemClassificationsRef.current = latestClassifications;
      itemCategoriesRef.current = latestCategories;
      itemMakersRef.current = latestMakers;
      saveCachedItemTaxonomy({
        classifications: latestClassifications,
        categories: latestCategories,
        makers: latestMakers,
      });

      // 品目マスタ
      try {
        const itemRes = await fetch(`${API_BASE_URL}/masters/item-masters`);
        if (itemRes.ok) {
          const data = await itemRes.json();
          if (Array.isArray(data)) {
            const normalized: ItemMaster[] = data.map((item: any) =>
              normalizeItemMasterRecord(item, latestClassifications, latestCategories, latestMakers)
            );
            setItemMasters(normalized);
            onClearErrorRef.current?.('items');
          }
        } else {
          const errMsg = await parseError(itemRes, '品目マスタ');
          onRecordErrorRef.current?.('items', errMsg);
        }
      } catch (e: any) {
        onRecordErrorRef.current?.('items', '品目マスタ接続エラー: ' + e.message);
      }

      // 承認フローマスタ
      try {
        const flowRes = await fetch(`${API_BASE_URL}/masters/approval-flows`);
        if (flowRes.ok) {
          const data = await flowRes.json();
          if (Array.isArray(data)) {
            setApprovalFlows(
              data.map((f: any) => ({
                ...f,
                targetOfficeIds: Array.isArray(f?.targetOfficeIds) ? f.targetOfficeIds : [],
                priority: Number.isFinite(Number(f?.priority)) ? Number(f.priority) : 0,
                steps: Array.isArray(f?.steps) ? f.steps : [],
              }))
            );
            onClearErrorRef.current?.('flows');
          }
        } else {
          const errMsg = await parseError(flowRes, '承認フロー');
          onRecordErrorRef.current?.('flows', errMsg);
        }
      } catch (e: any) {
        onRecordErrorRef.current?.('flows', '承認フロー接続エラー: ' + e.message);
      }
    } finally {
      isFetchingRef.current = false;
    }
  }, []);

  // 拠点操作
  const handleAddOffice = async (officeData: Omit<OfficeMaster, 'id'>) => {
    const originalOffices = [...offices];
    const newOffice: OfficeMaster = {
      ...officeData,
      id: `off-${Date.now()}`,
    };
    setOffices(prev => [...prev, newOffice]);
    try {
      const response = await fetch(`${API_BASE_URL}/masters/offices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newOffice)
      });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.error('Failed to add office:', e);
      setOffices(originalOffices);
      showMasterErrorModal?.('拠点マスターの追加', e.message || 'ネットワークエラーが発生しました。');
    }
  };

  const handleUpdateOffice = async (updatedOffice: OfficeMaster) => {
    const originalOffices = [...offices];
    setOffices(prev => prev.map((o) => (o.id === updatedOffice.id ? updatedOffice : o)));
    try {
      const response = await fetch(`${API_BASE_URL}/masters/offices/${updatedOffice.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedOffice)
      });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.error('Failed to update office:', e);
      setOffices(originalOffices);
      showMasterErrorModal?.('拠点マスターの更新', e.message || 'ネットワークエラーが発生しました。');
    }
  };

  const handleDeleteOffice = async (officeId: string) => {
    const originalOffices = [...offices];
    setOffices(prev => prev.filter((o) => o.id !== officeId));
    try {
      const response = await fetch(`${API_BASE_URL}/masters/offices/${officeId}`, { method: 'DELETE' });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.error('Failed to delete office:', e);
      setOffices(originalOffices);
      showMasterErrorModal?.('拠点マスターの削除', e.message || 'ネットワークエラーが発生しました。');
    }
  };

  // 部署操作
  const handleAddDivision = async (divisionData: Omit<DivisionMaster, 'id'>) => {
    const originalDivisions = [...divisions];
    const newDivision: DivisionMaster = {
      ...divisionData,
      id: `div-${Date.now()}`,
    };
    setDivisions(prev => [...prev, newDivision]);
    try {
      const response = await fetch(`${API_BASE_URL}/masters/divisions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newDivision)
      });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.error('Failed to add division:', e);
      setDivisions(originalDivisions);
      showMasterErrorModal?.('部署マスターの追加', e.message || 'ネットワークエラーが発生しました。');
    }
  };

  const handleUpdateDivision = async (updatedDivision: DivisionMaster) => {
    const originalDivisions = [...divisions];
    setDivisions(prev => prev.map((d) => (d.id === updatedDivision.id ? updatedDivision : d)));
    try {
      const response = await fetch(`${API_BASE_URL}/masters/divisions/${updatedDivision.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedDivision)
      });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.error('Failed to update division:', e);
      setDivisions(originalDivisions);
      showMasterErrorModal?.('部署マスターの更新', e.message || 'ネットワークエラーが発生しました。');
    }
  };

  const handleDeleteDivision = async (divisionId: string) => {
    const originalDivisions = [...divisions];
    setDivisions(prev => prev.filter((d) => d.id !== divisionId));
    try {
      const response = await fetch(`${API_BASE_URL}/masters/divisions/${divisionId}`, { method: 'DELETE' });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.error('Failed to delete division:', e);
      setDivisions(originalDivisions);
      showMasterErrorModal?.('部署マスターの削除', e.message || 'ネットワークエラーが発生しました。');
    }
  };

  // 役職操作
  const handleAddPosition = async (positionData: Omit<PositionMaster, 'id'>) => {
    const originalPositions = [...positions];
    const newPosition: PositionMaster = {
      ...positionData,
      id: `pos-${Date.now()}`,
    };
    setPositions(prev => [...prev, newPosition]);
    try {
      const response = await fetch(`${API_BASE_URL}/masters/positions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newPosition)
      });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.error('Failed to add position:', e);
      setPositions(originalPositions);
      showMasterErrorModal?.('役職マスターの追加', e.message || 'ネットワークエラーが発生しました。');
    }
  };

  const handleUpdatePosition = async (updatedPosition: PositionMaster) => {
    const originalPositions = [...positions];
    setPositions(prev => prev.map((p) => (p.id === updatedPosition.id ? updatedPosition : p)));
    try {
      const response = await fetch(`${API_BASE_URL}/masters/positions/${updatedPosition.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedPosition)
      });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.error('Failed to update position:', e);
      setPositions(originalPositions);
      showMasterErrorModal?.('役職マスターの更新', e.message || 'ネットワークエラーが発生しました。');
    }
  };

  const handleDeletePosition = async (positionId: string) => {
    const originalPositions = [...positions];
    setPositions(prev => prev.filter((p) => p.id !== positionId));
    try {
      const response = await fetch(`${API_BASE_URL}/masters/positions/${positionId}`, { method: 'DELETE' });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.error('Failed to delete position:', e);
      setPositions(originalPositions);
      showMasterErrorModal?.('役職マスターの削除', e.message || 'ネットワークエラーが発生しました。');
    }
  };

  // 品目マスタ操作
  const handleAddItemMaster = async (item: Omit<ItemMaster, 'id'>) => {
    const normalized = normalizeItemMasterRecord(
      { ...item, id: `itm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` },
      itemClassificationsRef.current,
      itemCategoriesRef.current,
      itemMakersRef.current
    );
    setItemMasters(prev => [...prev, normalized]);
    try {
      await fetch(`${API_BASE_URL}/masters/item-masters`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalized)
      });
      await refetchMasters();
    } catch (e) { console.error('Failed to save item master:', e); }
  };

  const handleUpdateItemMaster = async (updatedItem: ItemMaster) => {
    const normalizedItem = normalizeItemMasterRecord(
      updatedItem,
      itemClassificationsRef.current,
      itemCategoriesRef.current,
      itemMakersRef.current
    );
    setItemMasters(prev => prev.map(i => i.id === normalizedItem.id ? normalizedItem : i));
    try {
      await fetch(`${API_BASE_URL}/masters/item-masters/${normalizedItem.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalizedItem)
      });
      await refetchMasters();
    } catch (e) { console.error('Failed to update item master:', e); }
  };

  const handleDeleteItemMaster = async (id: string) => {
    setItemMasters(prev => prev.filter(i => i.id !== id));
    try {
      await fetch(`${API_BASE_URL}/masters/item-masters/${id}`, { method: 'DELETE' });
      await refetchMasters();
    } catch (e) { console.error('Failed to delete item master:', e); }
  };

  // 品名分類マスター CRUD
  const handleAddItemClassification = async (data: Omit<ItemClassificationMaster, 'id'>) => {
    const nextItem: ItemClassificationMaster = {
      ...data,
      id: `cls_${Date.now()}`,
      code: (data.code || '').trim() || `CLS_${Date.now().toString().slice(-4)}`,
      name: data.name.trim(),
      order: Number(data.order) || itemClassificationsRef.current.length + 1,
    };
    const nextList = [...itemClassificationsRef.current, nextItem].sort((a, b) => a.order - b.order);
    setItemClassifications(nextList);
    itemClassificationsRef.current = nextList;
    saveCachedItemTaxonomy({ classifications: nextList });
    try {
      const res = await fetch(`${API_BASE_URL}/masters/item-classifications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextItem),
      });
      if (res.status === 404) {
        setIsItemTaxonomyLocalFallback(true);
        return;
      }
      if (!res.ok) throw new Error(await getMasterErrorMessage(res));
      await refetchMasters();
    } catch (e: any) {
      if (e?.message && !e.message.includes('404')) {
        showMasterErrorModalRef.current?.('分類マスターの登録', e.message);
      }
    }
  };

  const handleUpdateItemClassification = async (updated: ItemClassificationMaster) => {
    const nextList = itemClassificationsRef.current
      .map((x) => (x.id === updated.id ? { ...updated, name: updated.name.trim() } : x))
      .sort((a, b) => a.order - b.order);
    setItemClassifications(nextList);
    itemClassificationsRef.current = nextList;
    saveCachedItemTaxonomy({ classifications: nextList });
    try {
      const res = await fetch(`${API_BASE_URL}/masters/item-classifications/${updated.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
      if (res.status === 404) {
        setIsItemTaxonomyLocalFallback(true);
        return;
      }
      if (!res.ok) throw new Error(await getMasterErrorMessage(res));
      await refetchMasters();
    } catch (e: any) {
      if (e?.message && !e.message.includes('404')) {
        showMasterErrorModalRef.current?.('分類マスターの更新', e.message);
      }
    }
  };

  const handleDeleteItemClassification = async (id: string) => {
    const nextList = itemClassificationsRef.current.filter((x) => x.id !== id);
    setItemClassifications(nextList);
    itemClassificationsRef.current = nextList;
    saveCachedItemTaxonomy({ classifications: nextList });
    try {
      const res = await fetch(`${API_BASE_URL}/masters/item-classifications/${id}`, {
        method: 'DELETE',
      });
      if (res.status === 404) {
        setIsItemTaxonomyLocalFallback(true);
        return;
      }
      if (!res.ok) throw new Error(await getMasterErrorMessage(res));
      await refetchMasters();
    } catch (e: any) {
      if (e?.message && !e.message.includes('404')) {
        showMasterErrorModalRef.current?.('分類マスターの削除', e.message);
      }
    }
  };

  // 品名カテゴリマスター CRUD
  const handleAddItemCategory = async (data: Omit<ItemCategoryMaster, 'id'>) => {
    const nextItem: ItemCategoryMaster = {
      ...data,
      id: `cat_${Date.now()}`,
      code: (data.code || '').trim() || `CAT_${Date.now().toString().slice(-4)}`,
      name: data.name.trim(),
      order: Number(data.order) || itemCategoriesRef.current.length + 1,
    };
    const nextList = [...itemCategoriesRef.current, nextItem].sort((a, b) => a.order - b.order);
    setItemCategories(nextList);
    itemCategoriesRef.current = nextList;
    saveCachedItemTaxonomy({ categories: nextList });
    try {
      const res = await fetch(`${API_BASE_URL}/masters/item-categories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextItem),
      });
      if (res.status === 404) {
        setIsItemTaxonomyLocalFallback(true);
        return;
      }
      if (!res.ok) throw new Error(await getMasterErrorMessage(res));
      await refetchMasters();
    } catch (e: any) {
      if (e?.message && !e.message.includes('404')) {
        showMasterErrorModalRef.current?.('カテゴリマスターの登録', e.message);
      }
    }
  };

  const handleUpdateItemCategory = async (updated: ItemCategoryMaster) => {
    const nextList = itemCategoriesRef.current
      .map((x) => (x.id === updated.id ? { ...updated, name: updated.name.trim() } : x))
      .sort((a, b) => a.order - b.order);
    setItemCategories(nextList);
    itemCategoriesRef.current = nextList;
    saveCachedItemTaxonomy({ categories: nextList });
    try {
      const res = await fetch(`${API_BASE_URL}/masters/item-categories/${updated.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
      if (res.status === 404) {
        setIsItemTaxonomyLocalFallback(true);
        return;
      }
      if (!res.ok) throw new Error(await getMasterErrorMessage(res));
      await refetchMasters();
    } catch (e: any) {
      if (e?.message && !e.message.includes('404')) {
        showMasterErrorModalRef.current?.('カテゴリマスターの更新', e.message);
      }
    }
  };

  const handleDeleteItemCategory = async (id: string) => {
    const nextList = itemCategoriesRef.current.filter((x) => x.id !== id);
    setItemCategories(nextList);
    itemCategoriesRef.current = nextList;
    saveCachedItemTaxonomy({ categories: nextList });
    try {
      const res = await fetch(`${API_BASE_URL}/masters/item-categories/${id}`, {
        method: 'DELETE',
      });
      if (res.status === 404) {
        setIsItemTaxonomyLocalFallback(true);
        return;
      }
      if (!res.ok) throw new Error(await getMasterErrorMessage(res));
      await refetchMasters();
    } catch (e: any) {
      if (e?.message && !e.message.includes('404')) {
        showMasterErrorModalRef.current?.('カテゴリマスターの削除', e.message);
      }
    }
  };

  // 品名メーカーマスター CRUD
  const handleAddItemMaker = async (data: Omit<ItemMakerMaster, 'id'>) => {
    const nextItem: ItemMakerMaster = {
      ...data,
      id: `mkr_${Date.now()}`,
      code: (data.code || '').trim() || `MKR_${Date.now().toString().slice(-4)}`,
      name: data.name.trim(),
      order: Number(data.order) || itemMakersRef.current.length + 1,
    };
    const nextList = [...itemMakersRef.current, nextItem].sort((a, b) => a.order - b.order);
    setItemMakers(nextList);
    itemMakersRef.current = nextList;
    saveCachedItemTaxonomy({ makers: nextList });
    try {
      const res = await fetch(`${API_BASE_URL}/masters/item-makers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextItem),
      });
      if (res.status === 404) {
        setIsItemTaxonomyLocalFallback(true);
        return;
      }
      if (!res.ok) throw new Error(await getMasterErrorMessage(res));
      await refetchMasters();
    } catch (e: any) {
      if (e?.message && !e.message.includes('404')) {
        showMasterErrorModalRef.current?.('メーカーマスターの登録', e.message);
      }
    }
  };

  const handleUpdateItemMaker = async (updated: ItemMakerMaster) => {
    const nextList = itemMakersRef.current
      .map((x) => (x.id === updated.id ? { ...updated, name: updated.name.trim() } : x))
      .sort((a, b) => a.order - b.order);
    setItemMakers(nextList);
    itemMakersRef.current = nextList;
    saveCachedItemTaxonomy({ makers: nextList });
    try {
      const res = await fetch(`${API_BASE_URL}/masters/item-makers/${updated.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
      if (res.status === 404) {
        setIsItemTaxonomyLocalFallback(true);
        return;
      }
      if (!res.ok) throw new Error(await getMasterErrorMessage(res));
      await refetchMasters();
    } catch (e: any) {
      if (e?.message && !e.message.includes('404')) {
        showMasterErrorModalRef.current?.('メーカーマスターの更新', e.message);
      }
    }
  };

  const handleDeleteItemMaker = async (id: string) => {
    const nextList = itemMakersRef.current.filter((x) => x.id !== id);
    setItemMakers(nextList);
    itemMakersRef.current = nextList;
    saveCachedItemTaxonomy({ makers: nextList });
    try {
      const res = await fetch(`${API_BASE_URL}/masters/item-makers/${id}`, {
        method: 'DELETE',
      });
      if (res.status === 404) {
        setIsItemTaxonomyLocalFallback(true);
        return;
      }
      if (!res.ok) throw new Error(await getMasterErrorMessage(res));
      await refetchMasters();
    } catch (e: any) {
      if (e?.message && !e.message.includes('404')) {
        showMasterErrorModalRef.current?.('メーカーマスターの削除', e.message);
      }
    }
  };

  // CSV / Excel 品名一括登録（専用バルクAPI優先、未反映404時は既存POST/PUTへ安全フォールバック）
  const handleBulkImportItemMasters = async (
    rows: ParsedItemImportRow[],
    duplicateMode: ItemMasterDuplicateMode
  ): Promise<ItemMasterBulkImportResult> => {
    const validRows = rows.filter((r) => r.status !== 'error' && r.payload);
    if (validRows.length === 0) {
      return { insertedCount: 0, updatedCount: 0, skippedCount: 0 };
    }

    const requestItems = validRows.map((r) => ({
      rowNumber: r.rowNumber,
      existingItemId: r.existingItemId,
      ...r.payload!,
    }));

    try {
      const res = await fetch(`${API_BASE_URL}/masters/item-masters/bulk-import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          duplicateMode,
          items: requestItems,
        }),
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        await refetchMasters();
        return {
          insertedCount: Number(data.insertedCount ?? 0),
          updatedCount: Number(data.updatedCount ?? 0),
          skippedCount: Number(data.skippedCount ?? 0),
          isFallback: false,
        };
      }

      if (res.status !== 404) {
        const errMsg = await getMasterErrorMessage(res);
        throw new Error(errMsg);
      }
    } catch (err: any) {
      // 404以外のサーバーエラー（バリデーションエラー等）はそのまま通知
      if (err?.message && !err.message.includes('404') && err.message !== 'Failed to fetch') {
        throw err;
      }
    }

    // バックエンド一括API未反映(404)時のフォールバック: 既存POST/PUTで逐次反映
    let insertedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    for (const row of validRows) {
      if (row.status === 'skip') {
        skippedCount += 1;
        continue;
      }
      if (row.status === 'overwrite' && row.existingItemId && row.payload) {
        const body = normalizeItemMasterRecord(
          { ...row.payload, id: row.existingItemId },
          itemClassificationsRef.current,
          itemCategoriesRef.current,
          itemMakersRef.current
        );
        const putRes = await fetch(`${API_BASE_URL}/masters/item-masters/${row.existingItemId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (putRes.ok) updatedCount += 1;
      } else if (row.status === 'new' && row.payload) {
        const body = normalizeItemMasterRecord(
          { ...row.payload, id: `itm_${Date.now()}_${row.rowNumber}` },
          itemClassificationsRef.current,
          itemCategoriesRef.current,
          itemMakersRef.current
        );
        const postRes = await fetch(`${API_BASE_URL}/masters/item-masters`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (postRes.ok) insertedCount += 1;
      }
    }

    await refetchMasters();
    return { insertedCount, updatedCount, skippedCount, isFallback: true };
  };

  // 承認フローマスタ操作
  const sendApprovalFlowRequest = async (
    url: string,
    init: RequestInit,
    fallbackPostBody?: ApprovalFlowRule
  ): Promise<Response> => {
    try {
      const res = await fetch(url, init);
      if ((res.status === 404 || res.status === 405) && fallbackPostBody) {
        return await fetch(`${API_BASE_URL}/masters/approval-flows`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fallbackPostBody),
        });
      }
      return res;
    } catch (firstErr) {
      // リバースプロキシのkeep-alive切断や一時的なサーバー再起動に対して1回自動リトライ（更新時はPOST upsertへフォールバック）
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (fallbackPostBody) {
        return await fetch(`${API_BASE_URL}/masters/approval-flows`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(fallbackPostBody),
        });
      }
      return await fetch(url, init);
    }
  };

  const handleAddApprovalFlow = async (flowData: Omit<ApprovalFlowRule, 'id'>) => {
    const originalFlows = [...approvalFlows];
    const newFlow: ApprovalFlowRule = {
      ...flowData,
      id: `flow-${Date.now()}`,
      targetOfficeIds: Array.isArray(flowData.targetOfficeIds) ? flowData.targetOfficeIds : [],
      priority: Number.isFinite(Number(flowData.priority)) ? Number(flowData.priority) : 0,
    };
    setApprovalFlows(prev => [...prev, newFlow]);
    try {
      const response = await sendApprovalFlowRequest(`${API_BASE_URL}/masters/approval-flows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newFlow)
      });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.warn('Failed to add approval flow:', e);
      setApprovalFlows(originalFlows);
      showMasterErrorModal?.(
        '承認フローの追加',
        e?.message && e.message !== 'Failed to fetch'
          ? e.message
          : 'APIサーバーとの通信に失敗しました。サーバーの稼働状況・ネットワーク接続をご確認のうえ、再度お試しください。'
      );
    }
  };

  const handleUpdateApprovalFlow = async (updatedFlow: ApprovalFlowRule) => {
    const originalFlows = [...approvalFlows];
    const normalizedFlow: ApprovalFlowRule = {
      ...updatedFlow,
      targetOfficeIds: Array.isArray(updatedFlow.targetOfficeIds) ? updatedFlow.targetOfficeIds : [],
      priority: Number.isFinite(Number(updatedFlow.priority)) ? Number(updatedFlow.priority) : 0,
    };
    setApprovalFlows(prev => prev.map(f => f.id === normalizedFlow.id ? normalizedFlow : f));
    try {
      const encodedId = encodeURIComponent(String(normalizedFlow.id));
      const response = await sendApprovalFlowRequest(
        `${API_BASE_URL}/masters/approval-flows/${encodedId}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(normalizedFlow)
        },
        normalizedFlow
      );
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.warn('Failed to update approval flow:', e);
      setApprovalFlows(originalFlows);
      showMasterErrorModal?.(
        '承認フローの更新',
        e?.message && e.message !== 'Failed to fetch'
          ? e.message
          : 'APIサーバーとの通信に失敗しました。サーバーの稼働状況・ネットワーク接続をご確認のうえ、再度お試しください。'
      );
    }
  };

  const handleDeleteApprovalFlow = async (id: string) => {
    const originalFlows = [...approvalFlows];
    setApprovalFlows(prev => prev.filter(f => f.id !== id));
    try {
      const encodedId = encodeURIComponent(String(id));
      const response = await sendApprovalFlowRequest(`${API_BASE_URL}/masters/approval-flows/${encodedId}`, {
        method: 'DELETE'
      });
      if (!response.ok) {
        const errMsg = await getMasterErrorMessage(response);
        throw new Error(errMsg);
      }
      await refetchMasters();
    } catch (e: any) {
      console.warn('Failed to delete approval flow:', e);
      setApprovalFlows(originalFlows);
      showMasterErrorModal?.(
        '承認フローの削除',
        e?.message && e.message !== 'Failed to fetch'
          ? e.message
          : 'APIサーバーとの通信に失敗しました。サーバーの稼働状況・ネットワーク接続をご確認のうえ、再度お試しください。'
      );
    }
  };

  useEffect(() => {
    refetchMasters();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    offices,
    divisions,
    positions,
    itemMasters,
    itemClassifications,
    itemCategories,
    itemMakers,
    isItemTaxonomyLocalFallback,
    approvalFlows,
    refetchMasters,
    handleAddOffice,
    handleUpdateOffice,
    handleDeleteOffice,
    handleAddDivision,
    handleUpdateDivision,
    handleDeleteDivision,
    handleAddPosition,
    handleUpdatePosition,
    handleDeletePosition,
    handleAddItemMaster,
    handleUpdateItemMaster,
    handleDeleteItemMaster,
    handleAddItemClassification,
    handleUpdateItemClassification,
    handleDeleteItemClassification,
    handleAddItemCategory,
    handleUpdateItemCategory,
    handleDeleteItemCategory,
    handleAddItemMaker,
    handleUpdateItemMaker,
    handleDeleteItemMaker,
    handleBulkImportItemMasters,
    handleAddApprovalFlow,
    handleUpdateApprovalFlow,
    handleDeleteApprovalFlow,
  };
}

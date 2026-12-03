import { useEffect, useMemo, useRef, useState } from 'react';
import { Site } from '../../types/site';
import { User } from '../../types';
import { API_BASE_URL } from '../../config/api';
import {
  InventoryPartCandidate,
  SelfInspectionDoorRecord,
  SelfInspectionOfficeConfig,
  SelfInspectionRecord,
} from '../../types/selfInspection';
import { createDefaultSelfInspectionOfficeConfig } from '../../constants/selfInspectionMasters';
import {
  buildInitialSelfInspectionFromSite,
  createEmptySelfInspectionDoor,
  enrichDoorWithInventoryParts,
  exportSelfInspectionToCrmExcel,
  fetchSelfInspectionBySiteId,
  fetchSelfInspectionOfficeConfigs,
  normalizeForMatch,
  resolveEffectiveOfficeConfig,
  saveSelfInspectionRecord,
} from '../../utils/selfInspectionUtils';
import { getPrimarySiteCode, getSiteCodes, normalizeSiteCodeList } from '../../utils/siteUtils';

export interface SelfInspectionStatusNotice {
  type: 'success' | 'error' | 'info';
  message: string;
}

export interface SiteSelfInspectionController {
  allConfigs: SelfInspectionOfficeConfig[];
  effectiveConfig: SelfInspectionOfficeConfig;
  record: SelfInspectionRecord | null;
  setRecord: React.Dispatch<React.SetStateAction<SelfInspectionRecord | null>>;
  selectedDoorIdx: number;
  setSelectedDoorIdx: React.Dispatch<React.SetStateAction<number>>;
  isLoading: boolean;
  isSavedRecord: boolean;
  hasUnsavedChanges: boolean;
  isSaving: boolean;
  isSyncingInventory: boolean;
  isExportingExcel: boolean;
  statusNotice: SelfInspectionStatusNotice | null;
  setStatusNotice: React.Dispatch<React.SetStateAction<SelfInspectionStatusNotice | null>>;
  handleSyncFromInventory: () => Promise<void>;
  handleSave: () => Promise<void>;
  handleExportExcel: () => Promise<void>;
  updateDoor: (doorIdx: number, patch: Partial<SelfInspectionDoorRecord>) => void;
  updateDoorCheck: (doorIdx: number, key: string, val: string) => void;
  handleSwapOuterInnerSensors: (doorIdx: number) => void;
  handleBatchOkForDoor: (doorIdx: number) => void;
  handleAddDoor: () => void;
  handleDuplicateDoor: (doorIdx: number) => void;
  handleRemoveDoor: (doorIdx: number) => void;
}

export function useSiteSelfInspection(params: {
  currentSite: Site | null;
  currentUser: User;
  liveSubParts?: Array<Record<string, any>>;
  enabled: boolean;
}): SiteSelfInspectionController {
  const { currentSite, currentUser, liveSubParts = [], enabled } = params;

  const [allConfigs, setAllConfigs] = useState<SelfInspectionOfficeConfig[]>([
    createDefaultSelfInspectionOfficeConfig(),
  ]);
  const [record, setRecord] = useState<SelfInspectionRecord | null>(null);
  const [selectedDoorIdx, setSelectedDoorIdx] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isSavedRecord, setIsSavedRecord] = useState(false);
  const [savedSignature, setSavedSignature] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingInventory, setIsSyncingInventory] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [statusNotice, setStatusNotice] = useState<SelfInspectionStatusNotice | null>(null);

  const loadedSiteIdRef = useRef<string | null>(null);

  // 適用する拠点設定を解決
  const effectiveConfig = useMemo<SelfInspectionOfficeConfig>(() => {
    const targetOfficeId = record?.officeId || currentUser.officeId || 'default';
    return resolveEffectiveOfficeConfig(allConfigs, targetOfficeId);
  }, [allConfigs, record?.officeId, currentUser.officeId]);

  // 現場切り替え時はキャッシュをリセット
  useEffect(() => {
    if (!currentSite?.id) {
      loadedSiteIdRef.current = null;
      setRecord(null);
      setIsSavedRecord(false);
      setSavedSignature('');
      setSelectedDoorIdx(0);
      setStatusNotice(null);
      return;
    }
    if (loadedSiteIdRef.current && loadedSiteIdRef.current !== currentSite.id) {
      loadedSiteIdRef.current = null;
      setRecord(null);
      setIsSavedRecord(false);
      setSavedSignature('');
      setSelectedDoorIdx(0);
      setStatusNotice(null);
    }
  }, [currentSite?.id]);

  // 入力タブまたは自主検査書タブが開かれたときに1度だけロード（タブ間切替時は状態を共有維持）
  useEffect(() => {
    if (!enabled || !currentSite?.id) return;
    if (loadedSiteIdRef.current === currentSite.id) return;

    let active = true;
    const siteSnapshot = currentSite;
    const subPartsSnapshot = liveSubParts;

    const init = async () => {
      setIsLoading(true);
      setStatusNotice(null);
      try {
        const [configs, existing] = await Promise.all([
          fetchSelfInspectionOfficeConfigs(),
          fetchSelfInspectionBySiteId(siteSnapshot.id),
        ]);
        if (!active) return;

        setAllConfigs(configs);
        const targetOfficeId = existing?.officeId || currentUser.officeId || 'default';
        const resolvedCfg = resolveEffectiveOfficeConfig(configs, targetOfficeId);

        if (existing && Array.isArray(existing.doors) && existing.doors.length > 0) {
          setRecord(existing);
          setSavedSignature(JSON.stringify(existing));
          setIsSavedRecord(true);
        } else {
          const draft = buildInitialSelfInspectionFromSite(
            siteSnapshot,
            currentUser,
            resolvedCfg,
            subPartsSnapshot
          );
          setRecord(draft);
          setSavedSignature(JSON.stringify(draft));
          setIsSavedRecord(false);
        }
        loadedSiteIdRef.current = siteSnapshot.id;
        setSelectedDoorIdx(0);
      } catch {
        if (!active) return;
        const fallbackCfg = createDefaultSelfInspectionOfficeConfig();
        const fallbackDraft = buildInitialSelfInspectionFromSite(
          siteSnapshot,
          currentUser,
          fallbackCfg,
          subPartsSnapshot
        );
        setRecord(fallbackDraft);
        setSavedSignature(JSON.stringify(fallbackDraft));
        setIsSavedRecord(false);
        loadedSiteIdRef.current = siteSnapshot.id;
      } finally {
        if (active) setIsLoading(false);
      }
    };

    init();
    return () => {
      active = false;
    };
  }, [enabled, currentSite?.id]);

  // 在庫DBから最新部品明細を取得して自動適合（複数現場コード時は全コードから合算取得、出力用 siteCode は代表1件目を維持）
  const handleSyncFromInventory = async () => {
    if (!record) return;
    const siteCodes = getSiteCodes(currentSite);
    const lookupCodes =
      siteCodes.length > 0
        ? siteCodes
        : normalizeSiteCodeList([record.siteCode]);
    const primaryCode = getPrimarySiteCode(currentSite) || lookupCodes[0] || '';

    if (lookupCodes.length === 0) {
      setStatusNotice({
        type: 'info',
        message:
          '現場コードが未設定のため在庫DBから照会できません。現場詳細情報または主要部品タブで現場コードを設定してください。',
      });
      return;
    }

    setIsSyncingInventory(true);
    setStatusNotice(null);
    try {
      const extParts: Array<Record<string, any>> = [];
      let primarySiteObj: Record<string, any> | null = null;
      const fetchedCodes: string[] = [];

      for (const code of lookupCodes) {
        const res = await fetch(
          `${API_BASE_URL}/sites/lookup/external?code=${encodeURIComponent(code)}`
        );
        if (!res.ok) continue;
        const json = await res.json();
        const payload = json?.data || json;
        if (!payload || payload?.isFallback) continue;
        fetchedCodes.push(code);
        if (!primarySiteObj) {
          primarySiteObj = payload?.site && typeof payload.site === 'object' ? payload.site : payload;
        }
        const codeParts: Array<Record<string, any>> = [
          ...(Array.isArray(payload?.parts) ? payload.parts : []),
          ...(Array.isArray(payload?.allParts) ? payload.allParts : []),
          ...(Array.isArray(payload?.items) ? payload.items : []),
          ...(Array.isArray(payload?.components) ? payload.components : []),
        ];
        for (const cp of codeParts) {
          extParts.push({ ...cp, _sourceSiteCode: code });
        }
      }

      if (fetchedCodes.length === 0) {
        throw new Error('在庫DBから該当する現場コードの情報を取得できませんでした。');
      }

      // 重複除去
      const seen = new Set<string>();
      const dedupParts = extParts.filter((p) => {
        const key = `${p._sourceSiteCode || ''}|${p.fittingNo || p.建具番号 || ''}|${p.partName || p.name || p.品名 || ''}|${p.partSpec || p.部品規格 || ''}|${p.partCode || p.code || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      const byFitting = new Map<string, InventoryPartCandidate[]>();
      const unassigned: InventoryPartCandidate[] = [];

      for (const p of dedupParts) {
        const fNo = String(p.fittingNo || p.建具番号 || p.tateguNo || p.fitting_no || '').trim();
        const cand: InventoryPartCandidate = {
          id: p.id ? String(p.id) : undefined,
          fittingNo: fNo || undefined,
          partName: String(p.partName || p.name || p.品名 || '').trim(),
          partSpec: String(p.partSpec || p.部品規格 || '').trim() || undefined,
          partCode: String(p.partCode || p.modelNumber || p.code || '').trim() || undefined,
          partCategory: p.partCategory,
          quantity: Number(p.quantity || p.count || 1) || 1,
          inStockDate: p.inStockDate || p.inboundDate,
          outStockDate: p.outStockDate || p.outboundDate,
          status: p.status || p.stockStatus,
        };
        if (!cand.partName && !cand.partCode) continue;
        if (fNo) {
          const k = normalizeForMatch(fNo);
          const list = byFitting.get(k) || [];
          list.push(cand);
          byFitting.set(k, list);
        } else {
          unassigned.push(cand);
        }
      }

      let enrichedDoorsCount = 0;
      const updatedDoors = record.doors.map((door) => {
        const key = normalizeForMatch(door.fittingNo);
        const candidates = [...(key ? byFitting.get(key) || [] : [])];
        if (record.doors.length === 1 && unassigned.length > 0) {
          candidates.push(...unassigned);
        }
        const existingCands = door.inventoryCandidates || [];
        for (const ec of existingCands) {
          if (!candidates.some((c) => c.partName === ec.partName && c.partSpec === ec.partSpec)) {
            candidates.push(ec);
          }
        }
        if (candidates.length > 0) enrichedDoorsCount++;
        return enrichDoorWithInventoryParts(door, candidates, effectiveConfig, {
          overwriteExisting: false,
        });
      });

      const siteObj = primarySiteObj;
      setRecord((prev) =>
        prev
          ? {
              ...prev,
              siteCode: prev.siteCode || primaryCode,
              drawingNo: prev.drawingNo || siteObj?.drawingNo || siteObj?.orderNo || '',
              contractClient:
                prev.contractClient || siteObj?.contractClient || siteObj?.customerName || siteObj?.client || '',
              buildingAddress: prev.buildingAddress || siteObj?.address || '',
              constructionCompany:
                prev.constructionCompany || siteObj?.constructionCompany || siteObj?.customerName || '',
              designOffice: prev.designOffice || siteObj?.designOffice || '',
              sashVendor: prev.sashVendor || siteObj?.sashVendor || '',
              ownerName: prev.ownerName || siteObj?.ownerName || '',
              buildingUse: prev.buildingUse || siteObj?.buildingUse || '',
              doors: updatedDoors,
            }
          : prev
      );

      setStatusNotice({
        type: 'success',
        message:
          dedupParts.length > 0
            ? `在庫DB（${fetchedCodes.join(', ')}）から ${dedupParts.length}件の部品明細を取得し、${enrichedDoorsCount}台へ自動適合・候補反映しました（既存の手入力項目は保持されています）。`
            : '在庫DBと接続しましたが、この現場コードに紐づく追加部品明細は見つかりませんでした。',
      });
    } catch (err: any) {
      setStatusNotice({
        type: 'error',
        message: err?.message || '在庫DBからの取得中にエラーが発生しました。',
      });
    } finally {
      setIsSyncingInventory(false);
    }
  };

  // 保存（NAS SQL Server + JSON 二重永続化、部品ステータス変更は行わない）
  const handleSave = async () => {
    if (!record) return;
    setIsSaving(true);
    setStatusNotice(null);
    const payload: SelfInspectionRecord = {
      ...record,
      updatedAt: new Date().toISOString(),
      updatedByName: currentUser.name,
    };
    const res = await saveSelfInspectionRecord(payload);
    setIsSaving(false);
    if (res.success) {
      const persisted = res.record || payload;
      setRecord(persisted);
      setSavedSignature(JSON.stringify(persisted));
      setIsSavedRecord(true);
      setStatusNotice({
        type: 'success',
        message: '自主検査書・CRM入力データを保存しました（主要部品のステータスは変更されていません）。',
      });
    } else {
      setStatusNotice({
        type: 'error',
        message: `保存に失敗しました: ${res.error || '不明なエラー'}`,
      });
    }
  };

  const handleExportExcel = async () => {
    if (!record) return;
    setIsExportingExcel(true);
    try {
      await exportSelfInspectionToCrmExcel(record);
      setStatusNotice({
        type: 'success',
        message: `CRM連携用Excel（72列 A〜BT / ${record.doors.length}台分）を出力しました。`,
      });
    } catch (err: any) {
      setStatusNotice({
        type: 'error',
        message: `Excel出力エラー: ${err?.message || '出力に失敗しました'}`,
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  // 扉データ更新ヘルパー
  const updateDoor = (doorIdx: number, patch: Partial<SelfInspectionDoorRecord>) => {
    setRecord((prev) => {
      if (!prev) return prev;
      const nextDoors = prev.doors.map((d, i) => (i === doorIdx ? { ...d, ...patch } : d));
      return { ...prev, doors: nextDoors };
    });
  };

  const updateDoorCheck = (doorIdx: number, key: string, val: string) => {
    setRecord((prev) => {
      if (!prev) return prev;
      const nextDoors = prev.doors.map((d, i) => {
        if (i !== doorIdx) return d;
        const nextCheck = { ...d.checkResults, [key]: val };
        const extraPatch: Partial<SelfInspectionDoorRecord> = {};
        if (key === 'stickers_applied') {
          if (val === '○' || val === 'レ') {
            if (!d.contactSticker) extraPatch.contactSticker = '有';
            if (!d.cautionSticker) extraPatch.cautionSticker = '有';
          }
        }
        return { ...d, ...extraPatch, checkResults: nextCheck };
      });
      return { ...prev, doors: nextDoors };
    });
  };

  // 外センサー ↔ 内センサー ワンタップ入替
  const handleSwapOuterInnerSensors = (doorIdx: number) => {
    if (!record) return;
    const d = record.doors[doorIdx];
    if (!d) return;
    updateDoor(doorIdx, {
      outerSensorMain: d.innerSensorMain,
      outerSensorMainLot: d.innerSensorMainLot,
      outerSensorSub: d.innerSensorSub,
      outerSensorSubLot: d.innerSensorSubLot,
      innerSensorMain: d.outerSensorMain,
      innerSensorMainLot: d.outerSensorMainLot,
      innerSensorSub: d.outerSensorSub,
      innerSensorSubLot: d.outerSensorSubLot,
    });
  };

  // 現在選択中の扉の判定項目を一括で初期「○」に設定
  const handleBatchOkForDoor = (doorIdx: number) => {
    if (!record) return;
    const d = record.doors[doorIdx];
    if (!d) return;
    const okCode = effectiveConfig.judgementOptions[0]?.code || '○';
    const nextCheck = { ...d.checkResults };
    for (const item of effectiveConfig.checkItems) {
      if (!item.isActive || item.inputType !== 'judgement') continue;
      if (!nextCheck[item.key] || nextCheck[item.key] === '') {
        nextCheck[item.key] = item.defaultVal || okCode;
      } else if (nextCheck[item.key] !== '－') {
        nextCheck[item.key] = okCode;
      }
    }
    updateDoor(doorIdx, { checkResults: nextCheck });
  };

  // 扉の追加・複製・削除
  const handleAddDoor = () => {
    if (!record) return;
    const nextIndex = record.doors.length + 1;
    const newDoor = createEmptySelfInspectionDoor(nextIndex, effectiveConfig, {
      constructionInputBy: record.inspectorName || '',
      doorLedgerInputBy: '',
    });
    setRecord((prev) => (prev ? { ...prev, doors: [...prev.doors, newDoor] } : prev));
    setSelectedDoorIdx(record.doors.length);
  };

  const handleDuplicateDoor = (doorIdx: number) => {
    if (!record) return;
    const src = record.doors[doorIdx];
    if (!src) return;
    const nextIndex = record.doors.length + 1;
    const clone: SelfInspectionDoorRecord = {
      ...src,
      id: `door-${Date.now()}-${nextIndex}`,
      doorIndex: nextIndex,
      fittingNo: src.fittingNo ? `${src.fittingNo}-2` : '',
      engineSerialNo: '',
      cbSerialNo: '',
      electricLockLot: '',
      electricLockCbLot: '',
      outerSensorMainLot: '',
      outerSensorSubLot: '',
      innerSensorMainLot: '',
      innerSensorSubLot: '',
      beamSensorLot: '',
      checkResults: { ...src.checkResults },
    };
    setRecord((prev) => (prev ? { ...prev, doors: [...prev.doors, clone] } : prev));
    setSelectedDoorIdx(record.doors.length);
  };

  const handleRemoveDoor = (doorIdx: number) => {
    if (!record || record.doors.length <= 1) return;
    const filtered = record.doors
      .filter((_, i) => i !== doorIdx)
      .map((d, idx) => ({ ...d, doorIndex: idx + 1 }));
    setRecord((prev) => (prev ? { ...prev, doors: filtered } : prev));
    setSelectedDoorIdx(Math.max(0, Math.min(doorIdx, filtered.length - 1)));
  };

  const hasUnsavedChanges = useMemo(() => {
    if (!record || !savedSignature) return false;
    return JSON.stringify(record) !== savedSignature;
  }, [record, savedSignature]);

  return {
    allConfigs,
    effectiveConfig,
    record,
    setRecord,
    selectedDoorIdx,
    setSelectedDoorIdx,
    isLoading,
    isSavedRecord,
    hasUnsavedChanges,
    isSaving,
    isSyncingInventory,
    isExportingExcel,
    statusNotice,
    setStatusNotice,
    handleSyncFromInventory,
    handleSave,
    handleExportExcel,
    updateDoor,
    updateDoorCheck,
    handleSwapOuterInnerSensors,
    handleBatchOkForDoor,
    handleAddDoor,
    handleDuplicateDoor,
    handleRemoveDoor,
  };
}

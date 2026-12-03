import { PartStatus, Site, SiteMainPart, SiteStatus, SiteSubPart } from '../types/site';
import { CalendarEvent } from '../types';

/**
 * 主要部品の建具番号（例: "AD1", "W-1", "SD-1", "1" 等）を解決するユーティリティ
 */
export function getFittingLabel(
  part: Partial<SiteMainPart> & { tateguNo?: string; 建具番号?: string },
  idx: number,
  _totalEgCount: number = 1
): string {
  // ① 建具番号 (fittingNo / tateguNo / 建具番号) が存在する場合は最優先でそのまま表示 (例: "AD1")
  const rawFitting = part.fittingNo || part.tateguNo || part.建具番号;
  if (rawFitting && String(rawFitting).trim()) {
    return String(rawFitting).trim();
  }
  // ② 機番 (serialNo) に建具情報がある場合
  if (part.serialNo && part.serialNo.trim()) {
    return part.serialNo.trim();
  }
  // ③ 備考欄からの明示的な建具番号抽出 (例: "建具: AD1", "建具番号: AD1")
  const noteStr = part.note || '';
  const explicitMatch = noteStr.match(/建具(?:番号|符号)?\s*[:：]\s*([A-Za-z0-9_-]+)/);
  if (explicitMatch && explicitMatch[1]) {
    return explicitMatch[1].trim();
  }

  // ★重要: 「CN-15T」などの機種名・型番を誤って建具番号と誤認しないこと！
  // 括弧内の明示的な表記 (例: "(AD1)" や "(1号機)") のみ対象とし、モデル番号キーワードは除外
  const pName = part.partName || '';
  const parenMatch = (pName + ' ' + noteStr).match(/[(（]\s*([A-Za-z0-9_-]+)\s*[)）]/);
  if (parenMatch && parenMatch[1]) {
    const candidate = parenMatch[1].trim();
    // 機種名・型番キーワードや一般的な記号を除外
    if (!/^(?:CN|KL|BL|DR|SEN|OPT|SET|SUS|ST|L=|\d+m|\d+mm)/i.test(candidate)) {
      return candidate;
    }
  }

  // ④ フォールバック: unitIndex または idx + 1
  const uIdx = part.unitIndex || (idx + 1);
  return String(uIdx);
}

/**
 * 品名から末尾の (AD1) や (1号機) 等の建具重複表記を除去して綺麗に表示
 */
export function cleanPartName(name: string = ''): string {
  if (!name) return '';
  return name.replace(/\s*[(（]\s*(?:\d+\s*(?:号機|台目)|[A-Za-z0-9_-]+)\s*[)）]\s*$/g, '').trim() || name;
}

/**
 * 外部在庫DBや日付文字列を YYYY-MM-DD 形式へ正規化
 */
export function normalizeExternalDate(raw?: string | null): string {
  if (!raw) return '';
  const s = String(raw).trim();
  if (!s || s === '未定' || s === '-' || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') {
    return '';
  }
  const slashNorm = s.replace(/\//g, '-');
  const m = slashNorm.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return '';
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

const PART_STATUS_RANK: Record<PartStatus, number> = {
  waiting_stock: 0,
  stock_in: 1,
  stock_out: 2,
  constructed: 3,
  inspected: 4,
};

export function deriveInventoryPartStatus(inStockDate?: string, outStockDate?: string): PartStatus {
  const outD = normalizeExternalDate(outStockDate);
  if (outD) return 'stock_out';
  const inD = normalizeExternalDate(inStockDate);
  if (inD) return 'stock_in';
  return 'waiting_stock';
}

export interface ExpandedExternalSiteData {
  isFallback: boolean;
  siteCode: string;
  siteName: string;
  customerName: string;
  address: string;
  orderNo: string;
  egCount: number;
  startDate: string;
  endDate: string;
  drawingUrl: string;
  mainParts: SiteMainPart[];
  subParts: SiteSubPart[];
}

/**
 * 外部在庫DBの現場取得レスポンス（詳細・部品一覧）を標準構造に展開
 */
export function expandExternalSitePayload(
  detailData: any,
  options?: {
    primaryWorkerId?: string;
    primaryWorkerName?: string;
    defaultConstructionDate?: string;
    sourceSiteCode?: string;
  }
): ExpandedExternalSiteData {
  const siteObj =
    detailData?.site && typeof detailData.site === 'object' ? detailData.site : detailData || {};

  const finalCode = String(
    siteObj.code || siteObj.siteCode || detailData?.code || detailData?.siteCode || options?.sourceSiteCode || ''
  ).trim().toUpperCase();
  const finalName = String(siteObj.name || siteObj.siteName || detailData?.name || detailData?.siteName || '').trim();
  const isFallback = Boolean(
    detailData?.isFallback ||
      siteObj?.isFallback ||
      finalName.includes('通信フォールバック')
  );
  const finalCustomer = String(
    siteObj.customerName || siteObj.client || siteObj.customer || detailData?.customerName || detailData?.customer || ''
  ).trim();
  const finalAddress = String(siteObj.address || detailData?.address || '').trim();
  const finalOrderNo = String(
    siteObj.drawingNo || siteObj.orderNo || detailData?.drawingNo || detailData?.orderNo || ''
  ).trim();
  const finalPeriod = String(siteObj.period || detailData?.period || '').trim();

  let sDate = normalizeExternalDate(siteObj.scheduledStartDate || detailData?.scheduledStartDate || '');
  let eDate = normalizeExternalDate(siteObj.scheduledEndDate || detailData?.scheduledEndDate || '');
  if (finalPeriod && (!sDate || !eDate)) {
    const pParts = finalPeriod.split(/[～~-]/);
    if (pParts[0] && !sDate) sDate = normalizeExternalDate(pParts[0]);
    if (pParts[1] && !eDate) eDate = normalizeExternalDate(pParts[1]);
  }

  const rawParts = Array.isArray(detailData?.parts)
    ? detailData.parts
    : Array.isArray(siteObj?.parts)
      ? siteObj.parts
      : [];

  const majorParts = rawParts.filter(
    (p: any) => p.category === 'major' || p.type === 'main' || p.isMain === true || (!p.type && p.category !== 'sub')
  );
  const totalMajorUnits = majorParts.reduce(
    (sum: number, p: any) => sum + Math.max(1, parseInt(String(p.quantity || p.count || p.qty || 1), 10) || 1),
    0
  );

  let finalEgCount =
    typeof siteObj.egCount === 'number'
      ? siteObj.egCount
      : parseInt(String(siteObj.egCount || detailData?.egCount || '0'), 10) || 0;
  if (finalEgCount <= 0) {
    finalEgCount = totalMajorUnits > 0 ? totalMajorUnits : 1;
  }

  const totalUnits = Math.max(finalEgCount, totalMajorUnits);
  const expandedMains: SiteMainPart[] = [];
  const subs: SiteSubPart[] = [];
  let globalMainIdx = 0;

  rawParts.forEach((p: any, idx: number) => {
    const isMain = p.category === 'major' || p.type === 'main' || p.isMain === true || (!p.type && p.category !== 'sub');
    const qty = Math.max(1, parseInt(String(p.quantity || p.count || p.qty || 1), 10) || 1);
    const inDate = normalizeExternalDate(p.inboundDate || p.inStockDate || p.nyukoDate || p.inDate || p.入庫日 || '');
    const outDate = normalizeExternalDate(p.outboundDate || p.outStockDate || p.syukkoDate || p.outDate || p.出庫日 || '');

    if (isMain) {
      const pFittingNo = String(
        p.fittingNo || p.建具番号 || p.tateguNo || p.tategu_no || p.tategu || p.建具符号 || p.fitting_no || p.fitting || ''
      ).trim();
      const pPartSpec = String(p.partSpec || p.modelNumber || p.部品規格 || '').trim();
      const pCode = String(
        p.partCode || p.modelNumber || p.code || p.model || pPartSpec || p.部品手配コード || ''
      ).trim();
      const pName = String(p.partName || p.name || p.品名 || '主要部品').trim();
      const noteStr = p.note || p.bikou || p.stockStatus || '';
      const machineMatch = (pName + ' ' + noteStr).match(/[(（]?(\d+)\s*(?:号機|台目|号)[)）]?/);
      const detectedUnitIndex = machineMatch ? parseInt(machineMatch[1], 10) : null;

      for (let i = 1; i <= qty; i++) {
        globalMainIdx++;
        const unitIndex =
          qty === 1 && detectedUnitIndex
            ? detectedUnitIndex
            : qty > 1
              ? i
              : totalUnits > 1
                ? globalMainIdx
                : 1;
        const originalQuantity = totalUnits > 1 ? totalUnits : Math.max(qty, 1);

        const codePrefix = finalCode ? `${finalCode}-` : '';
        expandedMains.push({
          id: p.id ? `${codePrefix}${p.id}-${i}` : `part-${codePrefix}${Date.now()}-${idx}-${i}`,
          partCode: pCode,
          partName: pName,
          fittingNo: pFittingNo || undefined,
          partSpec: pPartSpec || pCode || undefined,
          originalQuantity,
          unitIndex,
          quantity: 1,
          unit: p.unit || '台',
          inStockDate: inDate || undefined,
          outStockDate: outDate || undefined,
          constructionDate: options?.defaultConstructionDate || sDate || undefined,
          workerId: undefined,
          workerName: undefined,
          status: deriveInventoryPartStatus(inDate, outDate),
          sourceSiteCode: finalCode || undefined,
          note: noteStr || (pFittingNo ? `建具: ${pFittingNo}` : ''),
        });
      }
    } else {
      const pFittingNo = String(
        p.fittingNo || p.建具番号 || p.tateguNo || p.tategu_no || p.tategu || p.建具符号 || p.fitting_no || p.fitting || ''
      ).trim();
      const pPartSpec = String(p.partSpec || p.部品規格 || '').trim();
      const pCode = String(p.partCode || p.modelNumber || p.code || p.model || '').trim();
      const pName = String(p.partName || p.name || p.品名 || '付属部品').trim();
      const pCategory = String(p.partCategory || p.部品区分 || '').trim();
      const codePrefix = finalCode ? `${finalCode}-` : '';
      subs.push({
        id: p.id ? `${codePrefix}${String(p.id)}` : `sub-live-${codePrefix}${idx}`,
        fittingNo: pFittingNo || undefined,
        partCode: pCode,
        partSpec: pPartSpec || undefined,
        partCategory: pCategory || undefined,
        partName: pName,
        quantity: qty,
        unit: p.unit || '個',
        inStockDate: inDate || undefined,
        outStockDate: outDate || undefined,
        sourceSiteCode: finalCode || undefined,
        note: p.note || p.bikou || p.stockStatus || '',
      });
    }
  });

  return {
    isFallback,
    siteCode: finalCode,
    siteName: finalName,
    customerName: finalCustomer,
    address: finalAddress,
    orderNo: finalOrderNo,
    egCount: finalEgCount,
    startDate: sDate,
    endDate: eDate,
    drawingUrl: String(detailData?.drawingUrl || siteObj?.drawingUrl || '').trim(),
    mainParts: expandedMains,
    subParts: subs,
  };
}

/** 現場コード入力規則: 半角アルファベット3文字 + 数字3文字 + アルファベット1文字 (例: NHQ136A) */
export const SITE_CODE_PATTERN = /^[A-Za-z]{3}[0-9]{3}[A-Za-z]$/;

/**
 * 現場コード配列をトリム・大文字化・重複除去（順序維持）で正規化する
 */
export function normalizeSiteCodeList(codes?: Array<string | null | undefined> | null): string[] {
  if (!Array.isArray(codes)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of codes) {
    const trimmed = String(raw ?? '').trim().toUpperCase();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/**
 * 現場オブジェクトに紐づく全現場コード（先頭が代表コード）を取得する。
 * siteCodes 未対応バックエンド環境でも mainParts / subPartsCache の sourceSiteCode から安全に復元する。
 */
export function getSiteCodes(
  site?: Pick<Site, 'siteCode' | 'siteCodes' | 'mainParts' | 'subPartsCache'> | null
): string[] {
  if (!site) return [];
  const list: string[] = [];
  if (Array.isArray(site.siteCodes) && site.siteCodes.length > 0) {
    list.push(...site.siteCodes);
  }
  if (site.siteCode && site.siteCode.trim()) {
    const primaryNorm = site.siteCode.trim().toLowerCase();
    if (list.length === 0) {
      list.push(site.siteCode);
    } else if (!list.some((c) => String(c || '').trim().toLowerCase() === primaryNorm)) {
      list.unshift(site.siteCode);
    }
  }
  for (const mp of site.mainParts || []) {
    if (mp.sourceSiteCode && mp.sourceSiteCode.trim()) {
      list.push(mp.sourceSiteCode);
    }
  }
  for (const sp of site.subPartsCache || []) {
    if (sp.sourceSiteCode && sp.sourceSiteCode.trim()) {
      list.push(sp.sourceSiteCode);
    }
  }
  return normalizeSiteCodeList(list);
}

/**
 * 代表現場コード（1つ目）を取得する
 */
export function getPrimarySiteCode(
  site?: Pick<Site, 'siteCode' | 'siteCodes' | 'mainParts' | 'subPartsCache'> | null
): string {
  return getSiteCodes(site)[0] || '';
}

/**
 * 現場が指定コード（大文字小文字無視）を保持しているか判定する
 */
export function siteHasCode(
  site: Pick<Site, 'siteCode' | 'siteCodes' | 'mainParts' | 'subPartsCache'> | null | undefined,
  code?: string | null
): boolean {
  const target = String(code ?? '').trim().toLowerCase();
  if (!target || !site) return false;
  return getSiteCodes(site).some((c) => c.toLowerCase() === target);
}

/**
 * 現場から指定した現場コードを解除する。
 * removeParts=true の場合は該当コード由来の主要部品・付属部品を削除し、
 * removeParts=false の場合は部品を残しつつ sourceSiteCode を外して再復元を防ぐ。
 */
export function removeSiteCodeFromSite(
  site: Site,
  codeToRemove: string,
  options?: { removeParts?: boolean }
): Site {
  const targetLower = codeToRemove.trim().toLowerCase();
  const prevCodes = getSiteCodes(site);
  const wasPrimary = prevCodes.length > 0 && prevCodes[0].toLowerCase() === targetLower;
  const nextCodes = prevCodes.filter((c) => c.toLowerCase() !== targetLower);
  const nextPrimary = nextCodes[0] || '';

  const belongsToTarget = (src?: string) => {
    const s = (src || '').trim().toLowerCase();
    if (s) return s === targetLower;
    return wasPrimary && prevCodes.length === 1;
  };

  let nextMainParts = site.mainParts || [];
  let nextSubParts = site.subPartsCache || [];

  if (options?.removeParts) {
    nextMainParts = nextMainParts.filter((mp) => !belongsToTarget(mp.sourceSiteCode));
    nextSubParts = nextSubParts.filter((sp) => !belongsToTarget(sp.sourceSiteCode));
  } else {
    nextMainParts = nextMainParts.map((mp) =>
      belongsToTarget(mp.sourceSiteCode) ? { ...mp, sourceSiteCode: undefined } : mp
    );
    nextSubParts = nextSubParts.map((sp) =>
      belongsToTarget(sp.sourceSiteCode) ? { ...sp, sourceSiteCode: undefined } : sp
    );
  }

  return {
    ...site,
    siteCode: nextPrimary,
    siteCodes: nextCodes,
    egCount: Math.max(nextMainParts.length, nextCodes.length > 0 ? 1 : site.egCount || 1),
    mainParts: nextMainParts,
    subPartsCache: nextSubParts,
  };
}

export interface MatchedExternalSitePayload {
  found: boolean;
  isFallback: boolean;
  canonicalCode: string;
  detailData: any;
  expanded: ExpandedExternalSiteData | null;
}

/**
 * 外部在庫DB (/api/sites/lookup/external?code=...) のレスポンスから
 * 指定した現場コードと完全一致（大文字小文字無視）する有効なレコードを厳密に抽出する。
 * フォールバック応答・空データ・コード不一致は found: false として判定する。
 */
export function extractMatchingExternalSitePayload(
  json: any,
  lookupCode: string,
  options?: {
    primaryWorkerId?: string;
    primaryWorkerName?: string;
    defaultConstructionDate?: string;
  }
): MatchedExternalSitePayload {
  const normalizedTarget = (lookupCode || '').trim().toLowerCase();
  if (!json || !normalizedTarget) {
    return { found: false, isFallback: false, canonicalCode: '', detailData: null, expanded: null };
  }

  if (json.isFallback) {
    return { found: false, isFallback: true, canonicalCode: '', detailData: null, expanded: null };
  }

  const getCandidateCode = (item: any): string => {
    if (!item || typeof item !== 'object') return '';
    const siteObj = item.site && typeof item.site === 'object' ? item.site : item;
    return String(siteObj.code || siteObj.siteCode || item.code || item.siteCode || '').trim();
  };

  let matchedItem: any = null;

  if (Array.isArray(json.data)) {
    matchedItem =
      json.data.find((item: any) => getCandidateCode(item).toLowerCase() === normalizedTarget) || null;
  } else if (json.data && typeof json.data === 'object') {
    matchedItem = json.data;
  } else if (Array.isArray(json)) {
    matchedItem =
      json.find((item: any) => getCandidateCode(item).toLowerCase() === normalizedTarget) || null;
  } else if (json.site && typeof json.site === 'object') {
    matchedItem = json;
  } else if (typeof json === 'object' && (json.code || json.siteCode || Array.isArray(json.parts))) {
    matchedItem = json;
  }

  if (!matchedItem || typeof matchedItem !== 'object') {
    return { found: false, isFallback: false, canonicalCode: '', detailData: null, expanded: null };
  }

  if (matchedItem.isFallback || matchedItem.site?.isFallback) {
    return { found: false, isFallback: true, canonicalCode: '', detailData: null, expanded: null };
  }

  const expanded = expandExternalSitePayload(matchedItem, options);
  if (expanded.isFallback) {
    return { found: false, isFallback: true, canonicalCode: '', detailData: null, expanded: null };
  }

  const returnedCode = expanded.siteCode.trim();
  const hasRealContent = Boolean(
    returnedCode ||
      expanded.siteName ||
      expanded.mainParts.length > 0 ||
      expanded.subParts.length > 0
  );

  if (!hasRealContent) {
    return { found: false, isFallback: false, canonicalCode: '', detailData: null, expanded: null };
  }

  if (returnedCode && returnedCode.toLowerCase() !== normalizedTarget) {
    return { found: false, isFallback: false, canonicalCode: '', detailData: null, expanded: null };
  }

  return {
    found: true,
    isFallback: false,
    canonicalCode: returnedCode || lookupCode.trim().toUpperCase(),
    detailData: matchedItem,
    expanded,
  };
}

export interface InventorySyncResult {
  isFallback: boolean;
  hasChanges: boolean;
  updatedSite: Site;
  subParts: SiteSubPart[];
  changedMainDatesCount: number;
  changedMainStatusesCount: number;
  changedMainMetaCount: number;
  importedMainPartsCount: number;
  addedMainPartsCount: number;
  replacedMainPartsCount: number;
  changedSubPartsCount: number;
  changedSubStatusesCount: number;
  expandedMainPartsCount: number;
  expandedSubPartsCount: number;
  summaryMessage: string;
}

/**
 * 既存現場データと外部在庫DB取得結果を照合し、
 * 未取込部品の展開・増設部品の自動追加・コード変更時の全置換・入庫日/出庫日/ステータス/建具番号/EG台数の更新を行う
 */
export function mergeInventorySyncWithSite(
  currentSite: Site,
  externalRawData: any,
  options?: {
    siteCodeOverride?: string;
    siteNameOverride?: string;
    forceReplaceEmptyParts?: boolean;
    replaceExistingMainParts?: boolean;
    /** 複数現場コード時に対象コード単位でマージ/追記する（既存他コードの部品を保持） */
    appendOrScopeByCode?: boolean;
  }
): InventorySyncResult {
  const expanded = expandExternalSitePayload(externalRawData, {
    defaultConstructionDate: currentSite.constructionDate || currentSite.startDate || '',
    sourceSiteCode: options?.siteCodeOverride,
  });

  if (expanded.isFallback) {
    return {
      isFallback: true,
      hasChanges: false,
      updatedSite: currentSite,
      subParts: currentSite.subPartsCache || [],
      changedMainDatesCount: 0,
      changedMainStatusesCount: 0,
      changedMainMetaCount: 0,
      importedMainPartsCount: 0,
      addedMainPartsCount: 0,
      replacedMainPartsCount: 0,
      changedSubPartsCount: 0,
      changedSubStatusesCount: 0,
      expandedMainPartsCount: 0,
      expandedSubPartsCount: 0,
      summaryMessage: '',
    };
  }

  let hasChanges = false;
  let changedMainDatesCount = 0;
  let changedMainStatusesCount = 0;
  let changedMainMetaCount = 0;
  let importedMainPartsCount = 0;
  let addedMainPartsCount = 0;
  let replacedMainPartsCount = 0;
  let changedSubPartsCount = 0;
  let changedSubStatusesCount = 0;

  const targetSiteCode = (options?.siteCodeOverride || expanded.siteCode || currentSite.siteCode || '').trim().toUpperCase();
  const targetSiteCodeLower = targetSiteCode.toLowerCase();
  const existingCodes = getSiteCodes(currentSite);
  const siteLevelUpdates: Partial<Site> = {};

  // 複数現場コード管理: replaceExistingMainParts の場合は単独置換、それ以外はコード配列に追加保持
  let nextSiteCodes: string[];
  if (options?.replaceExistingMainParts) {
    nextSiteCodes = targetSiteCode ? [targetSiteCode] : [];
  } else if (options?.appendOrScopeByCode || existingCodes.length > 1) {
    nextSiteCodes = normalizeSiteCodeList([...existingCodes, targetSiteCode]);
  } else if (existingCodes.length === 0) {
    nextSiteCodes = targetSiteCode ? [targetSiteCode] : [];
  } else if (existingCodes[0].toLowerCase() === targetSiteCodeLower) {
    nextSiteCodes = existingCodes;
  } else {
    // 単一コードから別コードへ差し替え/追記時: appendOrScopeByCode が false なら代表コードを置換
    nextSiteCodes = targetSiteCode ? [targetSiteCode] : existingCodes;
  }

  const nextPrimaryCode = nextSiteCodes[0] || '';
  if (nextPrimaryCode !== (currentSite.siteCode || '').trim().toUpperCase()) {
    siteLevelUpdates.siteCode = nextPrimaryCode;
    hasChanges = true;
  }
  const existingCodesSig = existingCodes.join('|');
  const nextCodesSig = nextSiteCodes.join('|');
  if (nextCodesSig !== existingCodesSig) {
    siteLevelUpdates.siteCodes = nextSiteCodes;
    hasChanges = true;
  }

  const targetSiteName = (options?.siteNameOverride || '').trim();
  if (targetSiteName && targetSiteName !== (currentSite.siteName || '').trim()) {
    siteLevelUpdates.siteName = targetSiteName;
    hasChanges = true;
  } else if (!currentSite.siteName && expanded.siteName) {
    siteLevelUpdates.siteName = expanded.siteName;
    hasChanges = true;
  }
  if (!currentSite.customerName && expanded.customerName) {
    siteLevelUpdates.customerName = expanded.customerName;
    hasChanges = true;
  }
  if (!currentSite.address && expanded.address) {
    siteLevelUpdates.address = expanded.address;
    hasChanges = true;
  }
  if (!currentSite.orderNo && expanded.orderNo) {
    siteLevelUpdates.orderNo = expanded.orderNo;
    hasChanges = true;
  }
  if (!currentSite.startDate && expanded.startDate) {
    siteLevelUpdates.startDate = expanded.startDate;
    hasChanges = true;
  }
  if (!currentSite.endDate && expanded.endDate) {
    siteLevelUpdates.endDate = expanded.endDate;
    hasChanges = true;
  }
  if (!currentSite.constructionDate && expanded.startDate) {
    siteLevelUpdates.constructionDate = expanded.startDate;
    hasChanges = true;
  }

  const isMultiCodeScope =
    !options?.replaceExistingMainParts &&
    Boolean(targetSiteCode) &&
    (Boolean(options?.appendOrScopeByCode) || nextSiteCodes.length > 1);
  const isTargetPrimary =
    existingCodes.length === 0 || existingCodes[0].toLowerCase() === targetSiteCodeLower;

  const partBelongsToTargetCode = (src?: string): boolean => {
    if (!isMultiCodeScope) return true;
    const s = (src || '').trim().toLowerCase();
    if (s) return s === targetSiteCodeLower;
    // sourceSiteCode 未設定の既存部品は代表コード（1つ目）由来として扱う
    return isTargetPrimary;
  };

  let nextMainParts: SiteMainPart[] = currentSite.mainParts || [];

  if (options?.replaceExistingMainParts && expanded.mainParts.length > 0) {
    // 現場コードの入力し直し（変更）による主要部品の完全差し替え
    nextMainParts = expanded.mainParts;
    replacedMainPartsCount = nextMainParts.length;
    siteLevelUpdates.egCount = Math.max(expanded.egCount, nextMainParts.length, 1);
    hasChanges = true;
  } else if (nextMainParts.length === 0 && expanded.mainParts.length > 0) {
    // 現場名・図面番号等で先行登録されていた現場へ、後から在庫情報を初回取り込み
    nextMainParts = expanded.mainParts;
    importedMainPartsCount = nextMainParts.length;
    siteLevelUpdates.egCount = Math.max(expanded.egCount, nextMainParts.length, 1);
    hasChanges = true;
  } else if (expanded.mainParts.length > 0) {
    const scopedIndices: number[] = [];
    nextMainParts.forEach((mp, idx) => {
      if (partBelongsToTargetCode(mp.sourceSiteCode)) {
        scopedIndices.push(idx);
      }
    });

    if (isMultiCodeScope && scopedIndices.length === 0) {
      // 追加現場コードの主要部品を既存部品の末尾にマージ追加
      const existingIds = new Set(nextMainParts.map((p) => p.id));
      const appended = expanded.mainParts.map((lp, offset) => {
        const safeId =
          lp.id && !existingIds.has(lp.id)
            ? lp.id
            : `part-${targetSiteCode}-${Date.now()}-${nextMainParts.length + offset + 1}`;
        existingIds.add(safeId);
        return {
          ...lp,
          id: safeId,
          sourceSiteCode: targetSiteCode || lp.sourceSiteCode,
        };
      });
      nextMainParts = [...nextMainParts, ...appended];
      addedMainPartsCount = appended.length;
      const targetEgCount = Math.max(currentSite.egCount || 0, nextMainParts.length, 1);
      siteLevelUpdates.egCount = targetEgCount;
      nextMainParts = nextMainParts.map((p, idx) => ({
        ...p,
        unitIndex: p.unitIndex || idx + 1,
        originalQuantity: Math.max(p.originalQuantity || 1, targetEgCount),
      }));
      hasChanges = true;
    } else {
      const usedLiveIndices = new Set<number>();

      const findMatchingLivePart = (mp: SiteMainPart, scopedPos: number): SiteMainPart | undefined => {
        // 1. ID 一致（コード接頭辞有無の互換対応）
        const byId = expanded.mainParts.findIndex((lp, i) => {
          if (usedLiveIndices.has(i) || !lp.id || !mp.id) return false;
          return lp.id === mp.id || lp.id === `${targetSiteCode}-${mp.id}`;
        });
        if (byId >= 0) {
          usedLiveIndices.add(byId);
          return expanded.mainParts[byId];
        }
        // 2. 建具番号 (fittingNo) 一致
        if (mp.fittingNo && mp.fittingNo.trim()) {
          const mpFit = mp.fittingNo.trim();
          const byFit = expanded.mainParts.findIndex(
            (lp, i) => !usedLiveIndices.has(i) && lp.fittingNo && lp.fittingNo.trim() === mpFit
          );
          if (byFit >= 0) {
            usedLiveIndices.add(byFit);
            return expanded.mainParts[byFit];
          }
        }
        // 3. 型番・部品規格 (partCode / partSpec) 一致
        const mpCode = (mp.partCode || mp.partSpec || '').trim();
        if (mpCode) {
          const byCode = expanded.mainParts.findIndex(
            (lp, i) =>
              !usedLiveIndices.has(i) &&
              ((lp.partCode && lp.partCode.trim() === mpCode) || (lp.partSpec && lp.partSpec.trim() === mpCode))
          );
          if (byCode >= 0) {
            usedLiveIndices.add(byCode);
            return expanded.mainParts[byCode];
          }
        }
        // 4. スコープ内インデックス一致
        if (!usedLiveIndices.has(scopedPos) && expanded.mainParts[scopedPos]) {
          usedLiveIndices.add(scopedPos);
          return expanded.mainParts[scopedPos];
        }
        return undefined;
      };

      const scopedPosByGlobalIdx = new Map<number, number>();
      scopedIndices.forEach((gIdx, sPos) => scopedPosByGlobalIdx.set(gIdx, sPos));

      nextMainParts = nextMainParts.map((mp, idx) => {
        const scopedPos = scopedPosByGlobalIdx.get(idx);
        if (scopedPos === undefined) return mp;
        const live = findMatchingLivePart(mp, scopedPos);
        if (!live) return mp;

        const changes: Partial<SiteMainPart> = {};

        // 型番・品名・建具番号・部品規格の同期
        if (!mp.partCode && live.partCode) {
          changes.partCode = live.partCode;
          changedMainMetaCount++;
        }
        if (!mp.partName && live.partName) {
          changes.partName = live.partName;
          changedMainMetaCount++;
        }
        if (live.fittingNo && (!mp.fittingNo || mp.fittingNo !== live.fittingNo)) {
          changes.fittingNo = live.fittingNo;
          changedMainMetaCount++;
        }
        if (live.partSpec && (!mp.partSpec || mp.partSpec !== live.partSpec)) {
          changes.partSpec = live.partSpec;
          changedMainMetaCount++;
        }

        // 入庫日・出庫日の監視＆更新
        const curInDate = normalizeExternalDate(mp.inStockDate);
        const liveInDate = normalizeExternalDate(live.inStockDate);
        const curOutDate = normalizeExternalDate(mp.outStockDate);
        const liveOutDate = normalizeExternalDate(live.outStockDate);

        let dateUpdated = false;
        if (liveInDate && liveInDate !== curInDate) {
          changes.inStockDate = liveInDate;
          dateUpdated = true;
        }
        if (liveOutDate && liveOutDate !== curOutDate) {
          changes.outStockDate = liveOutDate;
          dateUpdated = true;
        }
        if (dateUpdated) {
          changedMainDatesCount++;
        }

        // ステータスの自動更新（施工済 / 自主検査済は後退させない）
        const effInDate = changes.inStockDate ?? curInDate;
        const effOutDate = changes.outStockDate ?? curOutDate;
        const impliedStatus = deriveInventoryPartStatus(effInDate, effOutDate);

        if (mp.status !== 'constructed' && mp.status !== 'inspected') {
          if (PART_STATUS_RANK[impliedStatus] > PART_STATUS_RANK[mp.status]) {
            changes.status = impliedStatus;
            changedMainStatusesCount++;
          }
        }

        if (Object.keys(changes).length > 0) {
          hasChanges = true;
          return {
            ...mp,
            ...changes,
            sourceSiteCode: mp.sourceSiteCode || (isMultiCodeScope ? targetSiteCode : mp.sourceSiteCode),
          };
        }
        return mp;
      });

      // 在庫DB側に存在し、既存部品と未マッチの追加部品（2台目以降など）を末尾に自動追加
      const unmatchedLives = expanded.mainParts.filter((_, i) => !usedLiveIndices.has(i));
      if (unmatchedLives.length > 0) {
        const existingIds = new Set(nextMainParts.map((p) => p.id));
        const appended = unmatchedLives.map((lp, offset) => {
          const safeId =
            lp.id && !existingIds.has(lp.id)
              ? lp.id
              : `part-sync-${targetSiteCode}-${Date.now()}-${nextMainParts.length + offset + 1}`;
          existingIds.add(safeId);
          return {
            ...lp,
            id: safeId,
            sourceSiteCode: targetSiteCode || lp.sourceSiteCode,
          };
        });
        nextMainParts = [...nextMainParts, ...appended];
        addedMainPartsCount = appended.length;
        hasChanges = true;
      }

      // EG台数および各部品の総台数 (originalQuantity)・号機 (unitIndex) を最新台数に同期
      const targetEgCount = isMultiCodeScope
        ? Math.max(currentSite.egCount || 0, nextMainParts.length, 1)
        : Math.max(expanded.egCount, nextMainParts.length, 1);
      if (targetEgCount > (currentSite.egCount || 0)) {
        siteLevelUpdates.egCount = targetEgCount;
        hasChanges = true;
      }
      if (
        addedMainPartsCount > 0 ||
        nextMainParts.some((p) => !p.originalQuantity || p.originalQuantity < targetEgCount)
      ) {
        nextMainParts = nextMainParts.map((p, idx) => ({
          ...p,
          unitIndex: p.unitIndex || idx + 1,
          originalQuantity: Math.max(p.originalQuantity || 1, targetEgCount),
        }));
        hasChanges = true;
      }
    }
  }

  // 付属部品の入庫日・出庫日・数量・建具符号変化を検知してキャッシュも更新（複数コード時は対象コード単位でマージ）
  const prevSubCache = currentSite.subPartsCache || [];
  const prevScopedSubs = isMultiCodeScope
    ? prevSubCache.filter((s) => partBelongsToTargetCode(s.sourceSiteCode))
    : prevSubCache;
  const otherCodeSubs = isMultiCodeScope
    ? prevSubCache.filter((s) => !partBelongsToTargetCode(s.sourceSiteCode))
    : [];

  const toSubSig = (arr: SiteSubPart[]) =>
    arr
      .map(
        (s) =>
          `${s.fittingNo || ''}|${s.partCode}|${s.partSpec || ''}|${s.partName}|${s.quantity}|${normalizeExternalDate(s.inStockDate)}|${normalizeExternalDate(s.outStockDate)}`
      )
      .join('||');

  const taggedExpandedSubs: SiteSubPart[] = expanded.subParts.map((s) => ({
    ...s,
    sourceSiteCode: s.sourceSiteCode || targetSiteCode || undefined,
  }));

  const hasSubChanges = options?.replaceExistingMainParts
    ? toSubSig(taggedExpandedSubs) !== toSubSig(prevScopedSubs)
    : taggedExpandedSubs.length > 0 && toSubSig(taggedExpandedSubs) !== toSubSig(prevScopedSubs);

  let mergedSubParts: SiteSubPart[] = prevSubCache;
  if (options?.replaceExistingMainParts) {
    mergedSubParts = taggedExpandedSubs;
  } else if (isMultiCodeScope) {
    mergedSubParts =
      taggedExpandedSubs.length > 0
        ? [...otherCodeSubs, ...taggedExpandedSubs]
        : prevSubCache;
  } else {
    mergedSubParts = taggedExpandedSubs.length > 0 ? taggedExpandedSubs : prevSubCache;
  }

  if (hasSubChanges) {
    // 何件の付属部品に日付・構成変更・ステータス変更があったか算出
    const prevMap = new Map(prevScopedSubs.map((s) => [`${s.fittingNo || ''}|${s.partCode}|${s.partName}`, s]));
    let diffCount = 0;
    let statusDiffCount = 0;
    for (const ns of taggedExpandedSubs) {
      const old = prevMap.get(`${ns.fittingNo || ''}|${ns.partCode}|${ns.partName}`);
      if (
        !old ||
        (old.fittingNo || '') !== (ns.fittingNo || '') ||
        normalizeExternalDate(old.inStockDate) !== normalizeExternalDate(ns.inStockDate) ||
        normalizeExternalDate(old.outStockDate) !== normalizeExternalDate(ns.outStockDate) ||
        old.quantity !== ns.quantity
      ) {
        diffCount++;
      }
      if (old) {
        const oldSubStatus = deriveInventoryPartStatus(old.inStockDate, old.outStockDate);
        const newSubStatus = deriveInventoryPartStatus(ns.inStockDate, ns.outStockDate);
        if (oldSubStatus !== newSubStatus) {
          statusDiffCount++;
        }
      }
    }
    changedSubPartsCount = taggedExpandedSubs.length > 0 ? Math.max(diffCount, 1) : prevScopedSubs.length;
    changedSubStatusesCount = statusDiffCount;
    siteLevelUpdates.subPartsCache = mergedSubParts;
    hasChanges = true;
  }

  // 在庫同期では現場全体の進捗ステータス（未着手 → 施工中 等）を自動昇格させない
  // （現場ステータスは施工スケジュール登録・乗り込み日時により管理する）
  const nextSiteStatus: SiteStatus = currentSite.status;

  const updatedSite: Site = hasChanges
    ? {
        ...currentSite,
        ...siteLevelUpdates,
        siteCode: siteLevelUpdates.siteCode !== undefined ? siteLevelUpdates.siteCode : (currentSite.siteCode || nextPrimaryCode),
        siteCodes: siteLevelUpdates.siteCodes !== undefined ? siteLevelUpdates.siteCodes : (nextSiteCodes.length > 0 ? nextSiteCodes : currentSite.siteCodes),
        mainParts: nextMainParts,
        status: nextSiteStatus,
      }
    : currentSite;

  const summaryParts: string[] = [];
  if (siteLevelUpdates.siteName) {
    summaryParts.push(`現場名を「${siteLevelUpdates.siteName}」に更新`);
  }
  if (replacedMainPartsCount > 0) {
    summaryParts.push(`主要部品を新コードの ${replacedMainPartsCount}台 に置き換え`);
  }
  if (importedMainPartsCount > 0) {
    summaryParts.push(`主要部品 ${importedMainPartsCount}台を取り込み`);
  }
  if (addedMainPartsCount > 0) {
    summaryParts.push(`主要部品 ${addedMainPartsCount}台を追加（計 ${nextMainParts.length}台）`);
  }
  if (changedMainDatesCount > 0 || changedMainStatusesCount > 0) {
    summaryParts.push(
      `主要部品の入出庫・進捗を更新 (${Math.max(changedMainDatesCount, changedMainStatusesCount)}台)`
    );
  }
  if (changedSubStatusesCount > 0) {
    summaryParts.push(`付属部品の入出庫ステータスを更新 (${changedSubStatusesCount}件)`);
  } else if (changedSubPartsCount > 0) {
    summaryParts.push(`付属部品の入出庫情報を更新 (${taggedExpandedSubs.length}件)`);
  }
  if (summaryParts.length === 0 && changedMainMetaCount > 0) {
    summaryParts.push(`建具番号・型番を同期 (${changedMainMetaCount}件)`);
  }

  return {
    isFallback: false,
    hasChanges,
    updatedSite,
    subParts: mergedSubParts,
    changedMainDatesCount,
    changedMainStatusesCount,
    changedMainMetaCount,
    importedMainPartsCount,
    addedMainPartsCount,
    replacedMainPartsCount,
    changedSubPartsCount,
    changedSubStatusesCount,
    expandedMainPartsCount: expanded.mainParts.length,
    expandedSubPartsCount: expanded.subParts.length,
    summaryMessage: summaryParts.join(' / '),
  };
}

/**
 * カレンダー予定の開始日時を日本標準時 (JST / UTC+9) 基準の epoch ミリ秒へ変換する
 */
export function parseEventStartMsJst(evt: Pick<CalendarEvent, 'start' | 'isAllDay'>): number | null {
  if (!evt?.start) return null;
  const raw = String(evt.start).trim();
  if (!raw) return null;

  // 終日イベントはその日の JST 00:00:00 を乗り込み開始時刻とする
  if (evt.isAllDay) {
    const dateOnlyMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    if (dateOnlyMatch && !/[zZ]|[+-]\d{2}:\d{2}$/.test(raw)) {
      const ms = new Date(`${dateOnlyMatch[1]}T00:00:00+09:00`).getTime();
      return Number.isNaN(ms) ? null : ms;
    }
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return null;
    const jstYmd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tokyo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(parsed);
    const ms = new Date(`${jstYmd}T00:00:00+09:00`).getTime();
    return Number.isNaN(ms) ? null : ms;
  }

  // タイムゾーン指定あり (Z または +09:00 等)
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw)) {
    const ms = new Date(raw).getTime();
    return Number.isNaN(ms) ? null : ms;
  }

  // 日付のみ (YYYY-MM-DD) -> JST 00:00:00
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const ms = new Date(`${raw}T00:00:00+09:00`).getTime();
    return Number.isNaN(ms) ? null : ms;
  }

  // タイムゾーンなし日時 (YYYY-MM-DDTHH:mm[:ss] または YYYY-MM-DD HH:mm[:ss]) -> JST として解釈
  const normalized = raw.replace(' ', 'T');
  const withSeconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized)
    ? `${normalized}:00`
    : normalized;
  const ms = new Date(`${withSeconds}+09:00`).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * 対象現場に紐づく施工スケジュール（カレンダー予定）を JST 開始日時昇順で抽出する
 */
export function getSiteLinkedEvents(site: Site, allEvents: CalendarEvent[] = []): CalendarEvent[] {
  if (!site || !Array.isArray(allEvents) || allEvents.length === 0) return [];
  const siteCodesLower = getSiteCodes(site).map((c) => c.toLowerCase());
  const siteNameNorm = (site.siteName || '').trim();

  return allEvents
    .filter((e) => {
      if (e.siteId && String(e.siteId) === String(site.id)) return true;
      const evtCodeLower = (e.siteCode || '').trim().toLowerCase();
      if (evtCodeLower && siteCodesLower.includes(evtCodeLower)) return true;
      if (e.type === 'construction') {
        const titleLower = (e.title || '').toLowerCase();
        if (siteCodesLower.some((code) => titleLower.includes(code))) return true;
        if (siteNameNorm && e.title && e.title.includes(siteNameNorm)) return true;
      }
      return false;
    })
    .sort((a, b) => (parseEventStartMsJst(a) ?? 0) - (parseEventStartMsJst(b) ?? 0));
}

/**
 * 施工スケジュールに担当者（参加者または登録者）が紐づいているか判定する
 */
export function hasScheduleParticipant(evt: CalendarEvent): boolean {
  if (Array.isArray(evt.attendees) && evt.attendees.length > 0) return true;
  if (evt.createdBy && (evt.createdBy.id || evt.createdBy.name)) return true;
  return false;
}

/**
 * 施工スケジュールの登録状況と JST 現在時刻から現場の有効ステータスを算出する
 * - 全施工完了 (completed) / 保留 (on_hold) はそのまま維持
 * - 施工スケジュールに誰かが登録されている場合:
 *   - 最も早い乗り込み開始日時より前 → 予定済 (scheduled)
 *   - 乗り込み開始日時以降 → 施工中 (in_progress)
 * - 施工スケジュール未登録の場合:
 *   - 予定済だった場合は未着手 (not_started) へ戻し、それ以外は現ステータスを維持（新規登録直後は未着手）
 */
export function deriveSiteStatusFromSchedules(
  site: Site,
  siteEvents: CalendarEvent[] = [],
  nowMs: number = Date.now()
): SiteStatus {
  if (site.status === 'completed' || site.status === 'on_hold') {
    return site.status;
  }

  const assignedStartTimes = siteEvents
    .filter(hasScheduleParticipant)
    .map((evt) => parseEventStartMsJst(evt))
    .filter((ms): ms is number => ms !== null);

  if (assignedStartTimes.length > 0) {
    const earliestStartMs = Math.min(...assignedStartTimes);
    return nowMs >= earliestStartMs ? 'in_progress' : 'scheduled';
  }

  if (site.status === 'scheduled') {
    return 'not_started';
  }

  return site.status || 'not_started';
}

export interface SubPartFittingGroup {
  key: string;
  fittingNo: string;
  label: string;
  sourceSiteCode?: string;
  mainPartSummary?: string;
  matchedMainPart: boolean;
  items: SiteSubPart[];
  counts: {
    total: number;
    stockOut: number;
    stockIn: number;
    waiting: number;
  };
}

export function normalizeFittingKey(raw?: string | null): string {
  if (!raw) return '';
  return String(raw)
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[－ー―‐]/g, '-')
    .trim()
    .toUpperCase();
}

export function buildScopedFittingKey(fittingKey: string, sourceSiteCode?: string, scopeByCode: boolean = false): string {
  if (!fittingKey) return '';
  const code = (sourceSiteCode || '').trim().toUpperCase();
  if (scopeByCode && code) {
    return `${code}::${fittingKey}`;
  }
  return fittingKey;
}

export function hasMultipleSourceSiteCodes(
  mainParts: SiteMainPart[] = [],
  subParts: SiteSubPart[] = []
): boolean {
  const codes = new Set<string>();
  for (const mp of mainParts) {
    if (mp.sourceSiteCode && mp.sourceSiteCode.trim()) codes.add(mp.sourceSiteCode.trim().toUpperCase());
  }
  for (const sp of subParts) {
    if (sp.sourceSiteCode && sp.sourceSiteCode.trim()) codes.add(sp.sourceSiteCode.trim().toUpperCase());
  }
  return codes.size > 1;
}

function resolveSubPartFittingNo(sub: SiteSubPart): string {
  const direct = String(
    sub.fittingNo || (sub as any).tateguNo || (sub as any).建具番号 || (sub as any).建具符号 || ''
  ).trim();
  if (direct) return direct;
  const noteStr = String(sub.note || '');
  const m = noteStr.match(/建具(?:番号|符号)?\s*[:：]\s*([A-Za-z0-9０-９_-]+)/);
  if (m && m[1]) return m[1].trim();
  return '';
}

/**
 * 付属部品一覧を建具符号（fittingNo）ごとにグループ化し、主要部品の並び順に合わせて整理する。
 * 複数の現場コードが混在する場合はコード×建具符号単位で衝突せずに分離する。
 */
export function groupSubPartsByFitting(
  subParts: SiteSubPart[],
  mainParts: SiteMainPart[] = []
): SubPartFittingGroup[] {
  if (!Array.isArray(subParts) || subParts.length === 0) return [];

  const scopeByCode = hasMultipleSourceSiteCodes(mainParts, subParts);
  const mainOrder: string[] = [];
  const mainMetaByKey = new Map<string, { label: string; summary: string; sourceSiteCode?: string }>();

  mainParts.forEach((mp, idx) => {
    const rawFit = String(mp.fittingNo || '').trim() || getFittingLabel(mp, idx, mainParts.length);
    const fitKey = normalizeFittingKey(rawFit);
    const key = buildScopedFittingKey(fitKey, mp.sourceSiteCode, scopeByCode);
    if (!key) return;
    if (!mainMetaByKey.has(key)) {
      mainOrder.push(key);
      mainMetaByKey.set(key, {
        label: rawFit,
        summary: cleanPartName(mp.partName || ''),
        sourceSiteCode: mp.sourceSiteCode ? mp.sourceSiteCode.trim().toUpperCase() : undefined,
      });
    }
  });

  const bucketMap = new Map<string, { fittingNo: string; sourceSiteCode?: string; items: SiteSubPart[] }>();
  const unassignedByCode = new Map<string, SiteSubPart[]>();

  for (const sub of subParts) {
    const fNo = resolveSubPartFittingNo(sub);
    const fitKey = normalizeFittingKey(fNo);
    const srcCode = sub.sourceSiteCode ? sub.sourceSiteCode.trim().toUpperCase() : undefined;
    const key = buildScopedFittingKey(fitKey, srcCode, scopeByCode);
    if (!key) {
      const uKey = scopeByCode && srcCode ? srcCode : '__all__';
      const arr = unassignedByCode.get(uKey) || [];
      arr.push(sub);
      unassignedByCode.set(uKey, arr);
      continue;
    }
    const existing = bucketMap.get(key);
    if (existing) {
      existing.items.push(sub);
    } else {
      bucketMap.set(key, { fittingNo: fNo, sourceSiteCode: srcCode, items: [sub] });
    }
  }

  const buildGroup = (
    key: string,
    fittingNo: string,
    label: string,
    items: SiteSubPart[],
    matchedMainPart: boolean,
    mainPartSummary?: string,
    sourceSiteCode?: string
  ): SubPartFittingGroup => {
    let stockOut = 0;
    let stockIn = 0;
    let waiting = 0;
    for (const item of items) {
      const st = deriveInventoryPartStatus(item.inStockDate, item.outStockDate);
      if (st === 'stock_out') stockOut++;
      else if (st === 'stock_in') stockIn++;
      else waiting++;
    }
    return {
      key,
      fittingNo,
      label,
      sourceSiteCode,
      mainPartSummary,
      matchedMainPart,
      items,
      counts: {
        total: items.length,
        stockOut,
        stockIn,
        waiting,
      },
    };
  };

  const groups: SubPartFittingGroup[] = [];
  const consumedKeys = new Set<string>();

  // 1. 主要部品に存在する建具符号の順に追加
  for (const key of mainOrder) {
    const bucket = bucketMap.get(key);
    if (!bucket) continue;
    consumedKeys.add(key);
    const meta = mainMetaByKey.get(key);
    groups.push(
      buildGroup(
        key,
        meta?.label || bucket.fittingNo,
        meta?.label || bucket.fittingNo,
        bucket.items,
        true,
        meta?.summary,
        meta?.sourceSiteCode || bucket.sourceSiteCode
      )
    );
  }

  // 2. 主要部品（EG）に含まれないが建具符号がある付属部品グループを自然順で追加
  const extraEntries = Array.from(bucketMap.entries())
    .filter(([key]) => !consumedKeys.has(key))
    .sort((a, b) => a[1].fittingNo.localeCompare(b[1].fittingNo, 'ja', { numeric: true }));

  for (const [key, bucket] of extraEntries) {
    groups.push(buildGroup(key, bucket.fittingNo, bucket.fittingNo, bucket.items, false, undefined, bucket.sourceSiteCode));
  }

  // 3. 建具符号が付いていない共通付属部品
  for (const [uKey, items] of unassignedByCode.entries()) {
    if (items.length === 0) continue;
    const srcCode = uKey === '__all__' ? undefined : uKey;
    groups.push(
      buildGroup(
        srcCode ? `__unassigned__::${srcCode}` : '__unassigned__',
        '',
        srcCode ? `建具符号なし（共通 · ${srcCode}）` : '建具符号なし（共通）',
        items,
        false,
        undefined,
        srcCode
      )
    );
  }

  return groups;
}


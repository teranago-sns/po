import * as XLSX from 'xlsx';
import {
  ItemCategoryMaster,
  ItemClassificationMaster,
  ItemMakerMaster,
  ItemMaster,
  ItemMasterDuplicateMode,
} from '../types';

export const DEFAULT_ITEM_CLASSIFICATIONS: ItemClassificationMaster[] = [
  { id: 'cls_replenish', code: 'CLS_REPLENISH', name: '補充', order: 1, description: '補充申請および発注申請で選択可能' },
  { id: 'cls_order', code: 'CLS_ORDER', name: '発注', order: 2, description: '発注申請で選択可能（補充申請では「すべて」切替時に表示）' },
];

export const DEFAULT_ITEM_CATEGORIES: ItemCategoryMaster[] = [
  { id: 'cat_parts', code: 'CAT_PARTS', name: '部品', order: 1 },
  { id: 'cat_eg', code: 'CAT_EG', name: 'EG', order: 2 },
  { id: 'cat_sensor', code: 'CAT_SENSOR', name: 'センサー', order: 3 },
];

export const DEFAULT_ITEM_MAKERS: ItemMakerMaster[] = [];

const CACHE_KEY_CLASSIFICATIONS = 'teranago_item_classifications_v1';
const CACHE_KEY_CATEGORIES = 'teranago_item_categories_v1';
const CACHE_KEY_MAKERS = 'teranago_item_makers_v1';
export const ITEM_TAXONOMY_UPDATED_EVENT = 'teranago_item_taxonomy_updated';

export interface ItemTaxonomyBundle {
  classifications: ItemClassificationMaster[];
  categories: ItemCategoryMaster[];
  makers: ItemMakerMaster[];
}

function sortByOrder<T extends { order?: number; name: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const oa = Number.isFinite(Number(a.order)) ? Number(a.order) : 9999;
    const ob = Number.isFinite(Number(b.order)) ? Number(b.order) : 9999;
    if (oa !== ob) return oa - ob;
    return a.name.localeCompare(b.name, 'ja');
  });
}

export function loadCachedItemTaxonomy(): ItemTaxonomyBundle {
  if (typeof window === 'undefined') {
    return {
      classifications: DEFAULT_ITEM_CLASSIFICATIONS,
      categories: DEFAULT_ITEM_CATEGORIES,
      makers: DEFAULT_ITEM_MAKERS,
    };
  }
  const readList = <T extends { id: string; name: string; order?: number }>(
    key: string,
    fallback: T[]
  ): T[] => {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return fallback;
      return sortByOrder(parsed.filter((x) => x && typeof x.name === 'string' && x.name.trim()));
    } catch {
      return fallback;
    }
  };

  const classifications = readList<ItemClassificationMaster>(
    CACHE_KEY_CLASSIFICATIONS,
    DEFAULT_ITEM_CLASSIFICATIONS
  );
  const categories = readList<ItemCategoryMaster>(
    CACHE_KEY_CATEGORIES,
    DEFAULT_ITEM_CATEGORIES
  );
  const makers = readList<ItemMakerMaster>(CACHE_KEY_MAKERS, DEFAULT_ITEM_MAKERS);

  return {
    classifications: classifications.length > 0 ? classifications : DEFAULT_ITEM_CLASSIFICATIONS,
    categories,
    makers,
  };
}

export function saveCachedItemTaxonomy(partial: Partial<ItemTaxonomyBundle>): void {
  if (typeof window === 'undefined') return;
  try {
    if (partial.classifications) {
      window.localStorage.setItem(
        CACHE_KEY_CLASSIFICATIONS,
        JSON.stringify(sortByOrder(partial.classifications))
      );
    }
    if (partial.categories) {
      window.localStorage.setItem(
        CACHE_KEY_CATEGORIES,
        JSON.stringify(sortByOrder(partial.categories))
      );
    }
    if (partial.makers) {
      window.localStorage.setItem(
        CACHE_KEY_MAKERS,
        JSON.stringify(sortByOrder(partial.makers))
      );
    }
    window.dispatchEvent(new CustomEvent(ITEM_TAXONOMY_UPDATED_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function findTaxonomyMatch<T extends { id: string; code: string; name: string }>(
  list: T[],
  key?: string | null
): T | undefined {
  const raw = String(key ?? '').trim();
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  return list.find(
    (entry) =>
      String(entry.id).trim().toLowerCase() === lower ||
      String(entry.code || '').trim().toLowerCase() === lower ||
      String(entry.name || '').trim().toLowerCase() === lower
  );
}

/**
 * 品名マスターレコードを最新2軸＋メーカー構造へ正規化する
 * 旧データの category（「補充」など）も後方互換で安全にマッピングする
 */
export function normalizeItemMasterRecord(
  raw: any,
  classifications: ItemClassificationMaster[],
  categories: ItemCategoryMaster[],
  makers: ItemMakerMaster[]
): ItemMaster {
  const rawPrice =
    raw?.defaultUnitPrice !== undefined && raw?.defaultUnitPrice !== null && raw?.defaultUnitPrice !== ''
      ? raw.defaultUnitPrice
      : raw?.unitPrice !== undefined && raw?.unitPrice !== null && raw?.unitPrice !== ''
      ? raw.unitPrice
      : raw?.price !== undefined && raw?.price !== null && raw?.price !== ''
      ? raw.price
      : undefined;
  const price =
    rawPrice !== undefined && Number.isFinite(Number(rawPrice)) ? Number(rawPrice) : undefined;

  // 1. 分類（ID / Code / Name / 旧category の順で解決）
  const legacyCategory = String(raw?.category || '').trim();
  const matchedCls =
    findTaxonomyMatch(classifications, raw?.classificationId) ||
    findTaxonomyMatch(classifications, raw?.classificationCode) ||
    findTaxonomyMatch(classifications, raw?.classificationName) ||
    findTaxonomyMatch(classifications, legacyCategory) ||
    (!raw?.classificationName && !legacyCategory
      ? findTaxonomyMatch(classifications, 'CLS_REPLENISH') || findTaxonomyMatch(classifications, '補充')
      : undefined);

  const classificationId = matchedCls?.id || (raw?.classificationId ? String(raw.classificationId) : undefined);
  const classificationCode =
    matchedCls?.code || (raw?.classificationCode ? String(raw.classificationCode) : undefined);
  const classificationName =
    matchedCls?.name ||
    (raw?.classificationName ? String(raw.classificationName).trim() : '') ||
    (legacyCategory && !findTaxonomyMatch(categories, legacyCategory) ? legacyCategory : '') ||
    '補充';

  // 2. カテゴリ（ID / Code / Name / 旧categoryがカテゴリ一致した場合）
  const matchedCat =
    findTaxonomyMatch(categories, raw?.itemCategoryId) ||
    findTaxonomyMatch(categories, raw?.itemCategoryCode) ||
    findTaxonomyMatch(categories, raw?.itemCategoryName) ||
    (legacyCategory && !findTaxonomyMatch(classifications, legacyCategory)
      ? findTaxonomyMatch(categories, legacyCategory)
      : undefined);

  const itemCategoryId = matchedCat?.id || (raw?.itemCategoryId ? String(raw.itemCategoryId) : undefined);
  const itemCategoryCode =
    matchedCat?.code || (raw?.itemCategoryCode ? String(raw.itemCategoryCode) : undefined);
  const itemCategoryName =
    matchedCat?.name || (raw?.itemCategoryName ? String(raw.itemCategoryName).trim() : '') || undefined;

  // 3. メーカー
  const matchedMaker =
    findTaxonomyMatch(makers, raw?.makerId) ||
    findTaxonomyMatch(makers, raw?.makerCode) ||
    findTaxonomyMatch(makers, raw?.makerName);

  const makerId = matchedMaker?.id || (raw?.makerId ? String(raw.makerId) : undefined);
  const makerCode = matchedMaker?.code || (raw?.makerCode ? String(raw.makerCode) : undefined);
  const makerName =
    matchedMaker?.name || (raw?.makerName ? String(raw.makerName).trim() : '') || undefined;

  return {
    ...raw,
    id: String(raw?.id || ''),
    code: raw?.code ? String(raw.code).trim() : '',
    name: String(raw?.name || '').trim(),
    classificationId,
    classificationCode,
    classificationName,
    itemCategoryId,
    itemCategoryCode,
    itemCategoryName,
    makerId,
    makerCode,
    makerName,
    category: classificationName || legacyCategory || '補充',
    defaultUnitPrice: price,
    unitPrice: price,
    unit: raw?.unit ? String(raw.unit).trim() : '',
    description: raw?.description ? String(raw.description).trim() : '',
    spec: raw?.spec ? String(raw.spec).trim() : '',
  };
}

/** 補充申請のデフォルト表示対象（「補充」分類）に該当するか判定 */
export function isReplenishmentItem(
  item: ItemMaster,
  classifications: ItemClassificationMaster[]
): boolean {
  const replenishMaster =
    findTaxonomyMatch(classifications, 'CLS_REPLENISH') ||
    findTaxonomyMatch(classifications, '補充');

  if (replenishMaster) {
    if (item.classificationId && item.classificationId === replenishMaster.id) return true;
    if (
      item.classificationCode &&
      item.classificationCode.toUpperCase() === replenishMaster.code.toUpperCase()
    ) {
      return true;
    }
    if (item.classificationName && item.classificationName.trim() === replenishMaster.name) {
      return true;
    }
  }

  const clsName = (item.classificationName || item.category || '').trim();
  return clsName === '補充' || clsName === '';
}

/** 品目が指定された分類ID/コード/名称に一致するか判定 */
export function matchesItemClassification(
  item: ItemMaster,
  filterValue: string,
  classifications: ItemClassificationMaster[]
): boolean {
  if (!filterValue || filterValue === 'all') return true;
  const target = findTaxonomyMatch(classifications, filterValue);
  if (target) {
    if (item.classificationId && item.classificationId === target.id) return true;
    if (
      item.classificationCode &&
      item.classificationCode.toUpperCase() === target.code.toUpperCase()
    ) {
      return true;
    }
    if ((item.classificationName || item.category || '').trim() === target.name) return true;
    if (
      target.code === 'CLS_REPLENISH' &&
      !(item.classificationName || '').trim() &&
      !(item.category || '').trim()
    ) {
      return true;
    }
    return false;
  }
  return (item.classificationName || item.category || '').trim() === filterValue;
}

/** 品目が指定されたカテゴリに一致するか判定 */
export function matchesItemCategory(
  item: ItemMaster,
  filterValue: string,
  categories: ItemCategoryMaster[]
): boolean {
  if (!filterValue || filterValue === 'all') return true;
  if (filterValue === '__unset__') {
    return !(item.itemCategoryId || item.itemCategoryName);
  }
  const target = findTaxonomyMatch(categories, filterValue);
  if (target) {
    if (item.itemCategoryId && item.itemCategoryId === target.id) return true;
    if (
      item.itemCategoryCode &&
      item.itemCategoryCode.toUpperCase() === target.code.toUpperCase()
    ) {
      return true;
    }
    return (item.itemCategoryName || '').trim() === target.name;
  }
  return (item.itemCategoryName || '').trim() === filterValue;
}

/** 品目が指定されたメーカーに一致するか判定 */
export function matchesItemMaker(
  item: ItemMaster,
  filterValue: string,
  makers: ItemMakerMaster[]
): boolean {
  if (!filterValue || filterValue === 'all') return true;
  if (filterValue === '__unset__') {
    return !(item.makerId || item.makerName);
  }
  const target = findTaxonomyMatch(makers, filterValue);
  if (target) {
    if (item.makerId && item.makerId === target.id) return true;
    if (item.makerCode && item.makerCode.toUpperCase() === target.code.toUpperCase()) return true;
    return (item.makerName || '').trim() === target.name;
  }
  return (item.makerName || '').trim() === filterValue;
}

// ============================================================
// CSV / Excel (xlsx, xls, csv) テンプレート出力 & 一括登録パーサー
// ============================================================

export type ItemImportRowStatus = 'new' | 'overwrite' | 'skip' | 'error';

export interface ParsedItemImportRow {
  rowNumber: number; // Excel/CSV上の行番号（ヘッダー1行目として2〜）
  status: ItemImportRowStatus;
  errors: string[];
  existingItemId?: string;
  raw: {
    code: string;
    name: string;
    classification: string;
    itemCategory: string;
    maker: string;
    unitPrice: string;
    unit: string;
    description: string;
  };
  payload?: Omit<ItemMaster, 'id'>;
}

export interface ParsedItemImportSummary {
  fileName: string;
  rows: ParsedItemImportRow[];
  newCount: number;
  overwriteCount: number;
  skipCount: number;
  errorCount: number;
}

const TEMPLATE_HEADERS = ['品番', '品名', '分類', 'カテゴリ', 'メーカー', '単価', '単位', '備考'];

/** 登録用 Excel (.xlsx) テンプレートをダウンロード（2シート構成: テンプレート＋登録済みマスター一覧） */
export function downloadItemMasterTemplateXlsx(
  classifications: ItemClassificationMaster[],
  categories: ItemCategoryMaster[],
  makers: ItemMakerMaster[]
): void {
  const firstCls = classifications[0]?.name || '補充';
  const secondCls = classifications[1]?.name || '発注';
  const firstCat = categories[0]?.name || '部品';
  const secondCat = categories[1]?.name || 'センサー';
  const firstMaker = makers[0]?.name || '';

  const templateData = [
    TEMPLATE_HEADERS,
    ['16010140', 'サンプル部品A', firstCls, firstCat, firstMaker, 2100, '個', '補充用標準在庫品'],
    ['24050010', 'サンプルセンサーB', secondCls, secondCat, firstMaker, 14800, '台', '案件発注品'],
  ];

  const wb = XLSX.utils.book_new();
  const wsTemplate = XLSX.utils.aoa_to_sheet(templateData);
  wsTemplate['!cols'] = [
    { wch: 16 },
    { wch: 30 },
    { wch: 12 },
    { wch: 14 },
    { wch: 18 },
    { wch: 12 },
    { wch: 8 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsTemplate, '品名一括登録');

  // シート2: 入力時にコピーして使える登録済みマスター参照一覧
  const maxLen = Math.max(classifications.length, categories.length, makers.length, 1);
  const masterRows: (string | number)[][] = [
    ['登録済み 分類', '登録済み カテゴリ', '登録済み メーカー'],
  ];
  for (let i = 0; i < maxLen; i += 1) {
    masterRows.push([
      classifications[i]?.name || '',
      categories[i]?.name || '',
      makers[i]?.name || '',
    ]);
  }
  const wsMasters = XLSX.utils.aoa_to_sheet(masterRows);
  wsMasters['!cols'] = [{ wch: 18 }, { wch: 18 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, wsMasters, '登録済みマスター一覧');

  XLSX.writeFile(wb, '品名マスター一括登録テンプレート.xlsx');
}

/** 登録用 CSV (UTF-8 BOM付) テンプレートをダウンロード */
export function downloadItemMasterTemplateCsv(
  classifications: ItemClassificationMaster[],
  categories: ItemCategoryMaster[],
  makers: ItemMakerMaster[]
): void {
  const firstCls = classifications[0]?.name || '補充';
  const secondCls = classifications[1]?.name || '発注';
  const firstCat = categories[0]?.name || '部品';
  const secondCat = categories[1]?.name || 'センサー';
  const firstMaker = makers[0]?.name || '';

  const rows = [
    TEMPLATE_HEADERS,
    ['16010140', 'サンプル部品A', firstCls, firstCat, firstMaker, '2100', '個', '補充用標準在庫品'],
    ['24050010', 'サンプルセンサーB', secondCls, secondCat, firstMaker, '14800', '台', '案件発注品'],
  ];
  const escapeCsv = (cell: string) => {
    const s = String(cell ?? '');
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const csvContent = '\uFEFF' + rows.map((r) => r.map(escapeCsv).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = '品名マスター一括登録テンプレート.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** 現在の品名マスター全件を Excel (.xlsx) へエクスポート（バックアップ・一括編集用） */
export function exportItemMastersToXlsx(items: ItemMaster[]): void {
  const rows: (string | number)[][] = [
    TEMPLATE_HEADERS,
    ...items.map((item) => [
      item.code || '',
      item.name || '',
      item.classificationName || item.category || '補充',
      item.itemCategoryName || '',
      item.makerName || '',
      item.defaultUnitPrice ?? item.unitPrice ?? '',
      item.unit || '',
      item.description || '',
    ]),
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 16 },
    { wch: 30 },
    { wch: 12 },
    { wch: 14 },
    { wch: 18 },
    { wch: 12 },
    { wch: 8 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, '品名マスター');
  XLSX.writeFile(wb, '品名マスター一覧.xlsx');
}

function normalizeHeaderKey(rawHeader: string): string {
  return String(rawHeader || '')
    .replace(/^\uFEFF/, '')
    .replace(/[\s　_\-（）()・/]/g, '')
    .toLowerCase();
}

function detectColumnIndices(headerRow: string[]) {
  const findCol = (aliases: string[]): number => {
    for (let i = 0; i < headerRow.length; i += 1) {
      const norm = normalizeHeaderKey(headerRow[i]);
      if (aliases.some((alias) => norm === alias)) return i;
    }
    return -1;
  };

  return {
    code: findCol(['品番', '品名コード', '商品コード', 'コード', 'code', 'itemcode']),
    name: findCol(['品名', '商品名', '名称', '品目名', 'name', 'itemname']),
    classification: findCol(['分類', '区分', '用途', '用途分類', 'classification', 'classificationname']),
    itemCategory: findCol(['カテゴリ', 'カテゴリー', '種別', 'itemcategory', 'category', 'itemcategoryname']),
    maker: findCol(['メーカー', 'メーカ', '製造元', 'ブランド', 'maker', 'makername']),
    unitPrice: findCol(['単価', '標準単価', '単価円', '価格', 'unitprice', 'defaultunitprice', 'price']),
    unit: findCol(['単位', 'unit']),
    description: findCol(['備考', '説明', 'メモ', '仕様', 'description', 'note', 'memo']),
  };
}

function decodeCsvBuffer(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  // UTF-8 BOM チェック
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('shift-jis').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

/**
 * CSV または Excel (.xlsx / .xls) ファイルを読み込み、
 * マスター厳格チェック（未登録の分類・カテゴリ・メーカーはエラー停止）＆重複判定（skip / overwrite）を行う
 */
export async function parseItemMasterImportFile(
  file: File,
  existingItems: ItemMaster[],
  classifications: ItemClassificationMaster[],
  categories: ItemCategoryMaster[],
  makers: ItemMakerMaster[],
  duplicateMode: ItemMasterDuplicateMode
): Promise<ParsedItemImportSummary> {
  const arrayBuffer = await file.arrayBuffer();
  const isCsv = /\.csv$/i.test(file.name);

  let workbook: XLSX.WorkBook;
  if (isCsv) {
    const csvText = decodeCsvBuffer(arrayBuffer);
    workbook = XLSX.read(csvText, { type: 'string', raw: false });
  } else {
    workbook = XLSX.read(arrayBuffer, { type: 'array', raw: false });
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('シートが見つかりませんでした。ファイル形式を確認してください。');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<any[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (!rawMatrix || rawMatrix.length < 2) {
    throw new Error('データ行が見つかりませんでした（1行目にヘッダー、2行目以降にデータを入力してください）。');
  }

  const headerRow = (rawMatrix[0] || []).map((cell) => String(cell ?? '').trim());
  const cols = detectColumnIndices(headerRow);

  if (cols.name < 0) {
    throw new Error(
      'ヘッダー行に「品名」列が見つかりません。テンプレートをダウンロードして列構成を確認してください。'
    );
  }

  // 既存品目の検索インデックス（品番優先、品番空の場合は品名一致）
  const existingByCode = new Map<string, ItemMaster>();
  const existingByName = new Map<string, ItemMaster>();
  for (const item of existingItems) {
    const normCode = (item.code || '').trim().toLowerCase();
    const normName = (item.name || '').trim().toLowerCase();
    if (normCode) existingByCode.set(normCode, item);
    if (normName) existingByName.set(normName, item);
  }

  const seenCodeInFile = new Map<string, number>();
  const seenNameWithoutCodeInFile = new Map<string, number>();

  const rows: ParsedItemImportRow[] = [];

  for (let i = 1; i < rawMatrix.length; i += 1) {
    const rowArr = rawMatrix[i] || [];
    const getCell = (colIdx: number) =>
      colIdx >= 0 && colIdx < rowArr.length ? String(rowArr[colIdx] ?? '').trim() : '';

    const raw = {
      code: getCell(cols.code),
      name: getCell(cols.name),
      classification: getCell(cols.classification),
      itemCategory: getCell(cols.itemCategory),
      maker: getCell(cols.maker),
      unitPrice: getCell(cols.unitPrice),
      unit: getCell(cols.unit),
      description: getCell(cols.description),
    };

    // 完全空行はスキップ
    if (Object.values(raw).every((v) => !v)) {
      continue;
    }

    const rowNumber = i + 1;
    const errors: string[] = [];

    if (!raw.name) {
      errors.push('「品名」が空欄です。');
    }

    // 分類チェック（必須・未登録はエラー停止）
    let matchedCls: ItemClassificationMaster | undefined;
    if (!raw.classification) {
      errors.push('「分類」が空欄です（登録済みの分類名を入力してください）。');
    } else {
      matchedCls = findTaxonomyMatch(classifications, raw.classification);
      if (!matchedCls) {
        errors.push(`未登録の分類「${raw.classification}」です。先に分類マスターへ登録してください。`);
      }
    }

    // カテゴリチェック（入力ありの場合は未登録エラー停止）
    let matchedCat: ItemCategoryMaster | undefined;
    if (raw.itemCategory) {
      matchedCat = findTaxonomyMatch(categories, raw.itemCategory);
      if (!matchedCat) {
        errors.push(`未登録のカテゴリ「${raw.itemCategory}」です。先にカテゴリマスターへ登録してください。`);
      }
    }

    // メーカーチェック（入力ありの場合は未登録エラー停止）
    let matchedMaker: ItemMakerMaster | undefined;
    if (raw.maker) {
      matchedMaker = findTaxonomyMatch(makers, raw.maker);
      if (!matchedMaker) {
        errors.push(`未登録のメーカー「${raw.maker}」です。先にメーカーマスターへ登録してください。`);
      }
    }

    // 単価チェック
    let parsedPrice: number | undefined;
    if (raw.unitPrice !== '') {
      const cleaned = raw.unitPrice.replace(/[¥￥,\s円]/g, '');
      const num = Number(cleaned);
      if (!Number.isFinite(num) || num < 0) {
        errors.push(`単価「${raw.unitPrice}」は0以上の数値で入力してください。`);
      } else {
        parsedPrice = num;
      }
    }

    // ファイル内重複チェック
    const lowerCode = raw.code.toLowerCase();
    const lowerName = raw.name.toLowerCase();
    if (lowerCode) {
      const prevRow = seenCodeInFile.get(lowerCode);
      if (prevRow) {
        errors.push(`品番「${raw.code}」がファイル内の ${prevRow}行目 と重複しています。`);
      } else {
        seenCodeInFile.set(lowerCode, rowNumber);
      }
    } else if (lowerName) {
      const prevRow = seenNameWithoutCodeInFile.get(lowerName);
      if (prevRow) {
        errors.push(`品番未指定の品名「${raw.name}」がファイル内の ${prevRow}行目 と重複しています。`);
      } else {
        seenNameWithoutCodeInFile.set(lowerName, rowNumber);
      }
    }

    // 既存マスターとの重複判定（品番優先、品番未入力時は品名一致）
    const existingMatch = lowerCode
      ? existingByCode.get(lowerCode)
      : lowerName
      ? existingByName.get(lowerName)
      : undefined;

    if (errors.length > 0) {
      rows.push({
        rowNumber,
        status: 'error',
        errors,
        existingItemId: existingMatch?.id,
        raw,
      });
      continue;
    }

    const status: ItemImportRowStatus = existingMatch
      ? duplicateMode === 'overwrite'
        ? 'overwrite'
        : 'skip'
      : 'new';

    const payload: Omit<ItemMaster, 'id'> = {
      code: raw.code || existingMatch?.code || `ITM-${Date.now().toString().slice(-4)}-${rowNumber}`,
      name: raw.name,
      classificationId: matchedCls!.id,
      classificationCode: matchedCls!.code,
      classificationName: matchedCls!.name,
      itemCategoryId: matchedCat?.id,
      itemCategoryCode: matchedCat?.code,
      itemCategoryName: matchedCat?.name,
      makerId: matchedMaker?.id,
      makerCode: matchedMaker?.code,
      makerName: matchedMaker?.name,
      category: matchedCls!.name,
      defaultUnitPrice: parsedPrice,
      unitPrice: parsedPrice,
      unit: raw.unit,
      description: raw.description,
    };

    rows.push({
      rowNumber,
      status,
      errors: [],
      existingItemId: existingMatch?.id,
      raw,
      payload,
    });
  }

  return {
    fileName: file.name,
    rows,
    newCount: rows.filter((r) => r.status === 'new').length,
    overwriteCount: rows.filter((r) => r.status === 'overwrite').length,
    skipCount: rows.filter((r) => r.status === 'skip').length,
    errorCount: rows.filter((r) => r.status === 'error').length,
  };
}

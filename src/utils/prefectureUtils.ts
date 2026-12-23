import { OfficeMaster, User } from '../types';
import { doesUserMatchOffice } from './masterResolver';

/** 日本の47都道府県（正規名称） */
export const JAPAN_PREFECTURES: readonly string[] = [
  '北海道',
  '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県',
  '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
  '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県',
  '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県',
  '鳥取県', '島根県', '岡山県', '広島県', '山口県',
  '徳島県', '香川県', '愛媛県', '高知県',
  '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県',
] as const;

/** 都道府県表記が省略された住所（政令指定都市・主要都市・東京23区等）からの補完マップ */
const CITY_TO_PREFECTURE_FALLBACK: Array<{ keyword: string; prefecture: string }> = [
  { keyword: '札幌市', prefecture: '北海道' },
  { keyword: '仙台市', prefecture: '宮城県' },
  { keyword: 'さいたま市', prefecture: '埼玉県' },
  { keyword: '千葉市', prefecture: '千葉県' },
  { keyword: '横浜市', prefecture: '神奈川県' },
  { keyword: '川崎市', prefecture: '神奈川県' },
  { keyword: '相模原市', prefecture: '神奈川県' },
  { keyword: '新潟市', prefecture: '新潟県' },
  { keyword: '静岡市', prefecture: '静岡県' },
  { keyword: '浜松市', prefecture: '静岡県' },
  { keyword: '名古屋市', prefecture: '愛知県' },
  { keyword: '豊田市', prefecture: '愛知県' },
  { keyword: '岡崎市', prefecture: '愛知県' },
  { keyword: '豊橋市', prefecture: '愛知県' },
  { keyword: '岐阜市', prefecture: '岐阜県' },
  { keyword: '津市', prefecture: '三重県' },
  { keyword: '四日市市', prefecture: '三重県' },
  { keyword: '京都市', prefecture: '京都府' },
  { keyword: '大阪市', prefecture: '大阪府' },
  { keyword: '堺市', prefecture: '大阪府' },
  { keyword: '神戸市', prefecture: '兵庫県' },
  { keyword: '岡山市', prefecture: '岡山県' },
  { keyword: '広島市', prefecture: '広島県' },
  { keyword: '北九州市', prefecture: '福岡県' },
  { keyword: '福岡市', prefecture: '福岡県' },
  { keyword: '熊本市', prefecture: '熊本県' },
  // 東京23区（住所に「東京都」が省略されたケース）
  { keyword: '千代田区', prefecture: '東京都' },
  { keyword: '中央区', prefecture: '東京都' },
  { keyword: '港区', prefecture: '東京都' },
  { keyword: '新宿区', prefecture: '東京都' },
  { keyword: '文京区', prefecture: '東京都' },
  { keyword: '台東区', prefecture: '東京都' },
  { keyword: '墨田区', prefecture: '東京都' },
  { keyword: '江東区', prefecture: '東京都' },
  { keyword: '品川区', prefecture: '東京都' },
  { keyword: '目黒区', prefecture: '東京都' },
  { keyword: '大田区', prefecture: '東京都' },
  { keyword: '世田谷区', prefecture: '東京都' },
  { keyword: '渋谷区', prefecture: '東京都' },
  { keyword: '中野区', prefecture: '東京都' },
  { keyword: '杉並区', prefecture: '東京都' },
  { keyword: '豊島区', prefecture: '東京都' },
  { keyword: '北区', prefecture: '東京都' },
  { keyword: '荒川区', prefecture: '東京都' },
  { keyword: '板橋区', prefecture: '東京都' },
  { keyword: '練馬区', prefecture: '東京都' },
  { keyword: '足立区', prefecture: '東京都' },
  { keyword: '葛飾区', prefecture: '東京都' },
  { keyword: '江戸川区', prefecture: '東京都' },
];

/** 震度設定キー -> P2P地震情報 API 数値スケール */
export const INTENSITY_KEY_TO_SCALE: Record<string, number> = {
  '1': 10,
  '2': 20,
  '3': 30,
  '4': 40,
  '5minus': 45,
  '5plus': 50,
  '6minus': 55,
  '6plus': 60,
  '7': 70,
};

export function formatIntensityScale(scale: number): string {
  if (scale >= 70) return '震度7';
  if (scale >= 60) return '震度6強';
  if (scale >= 55) return '震度6弱';
  if (scale >= 50) return '震度5強';
  if (scale >= 45) return '震度5弱';
  if (scale >= 40) return '震度4';
  if (scale >= 30) return '震度3';
  if (scale >= 20) return '震度2';
  if (scale >= 10) return '震度1';
  return '震度0 / 観測なし';
}

/**
 * 住所文字列（例: "〒460-0008 愛知県名古屋市中区栄..."）から47都道府県名を抽出する。
 * 判別できない場合は null を返す。
 */
export function extractPrefectureFromAddress(rawAddress?: string | null): string | null {
  if (!rawAddress) return null;
  const normalized = String(rawAddress)
    .replace(/[〒\u3000\s]+/g, ' ')
    .trim();
  if (!normalized) return null;

  // 1. 47都道府県の正規名称マッチ（郵便番号・空白の直後、または文字列中）
  for (const pref of JAPAN_PREFECTURES) {
    if (normalized.includes(pref)) {
      return pref;
    }
  }

  // 2. 県・府・都が省略された先頭一致（例: "愛知 名古屋市..." 等は誤爆防止のため先頭のみ）
  const withoutZip = normalized.replace(/^\d{3}-?\d{4}\s*/, '');
  for (const pref of JAPAN_PREFECTURES) {
    const shortName = pref === '北海道' ? pref : pref.slice(0, -1);
    if (shortName.length >= 2 && withoutZip.startsWith(shortName)) {
      return pref;
    }
  }

  // 3. 政令指定都市・主要都市からの補完（住所に都道府県が省略されている場合）
  for (const entry of CITY_TO_PREFECTURE_FALLBACK) {
    if (normalized.includes(entry.keyword)) {
      return entry.prefecture;
    }
  }

  return null;
}

export interface OfficeMonitoringItem {
  office: OfficeMaster;
  prefecture: string | null;
  location: string;
  memberCount: number;
}

export interface OfficeMonitoringSummary {
  items: OfficeMonitoringItem[];
  monitoredOffices: OfficeMonitoringItem[];
  unresolvedOffices: OfficeMonitoringItem[];
  monitoredPrefectures: string[];
  officesByPrefecture: Record<string, OfficeMonitoringItem[]>;
}

/**
 * 拠点マスター（OfficeMaster）の住所から、監視対象の都道府県と営業所マッピングを算出する。
 */
export function buildOfficeMonitoringSummary(
  offices: OfficeMaster[],
  allUsers: User[] = []
): OfficeMonitoringSummary {
  const items: OfficeMonitoringItem[] = (offices || []).map((office) => {
    const location = (office.location || '').trim();
    const prefecture = extractPrefectureFromAddress(location);
    const memberCount = allUsers.filter((u) => doesUserMatchOffice(u, office.id, offices)).length;
    return {
      office,
      prefecture,
      location,
      memberCount,
    };
  });

  const monitoredOffices = items.filter((item) => Boolean(item.prefecture));
  const unresolvedOffices = items.filter((item) => !item.prefecture);

  const officesByPrefecture: Record<string, OfficeMonitoringItem[]> = {};
  const prefOrder: string[] = [];

  for (const item of monitoredOffices) {
    if (!item.prefecture) continue;
    if (!officesByPrefecture[item.prefecture]) {
      officesByPrefecture[item.prefecture] = [];
      prefOrder.push(item.prefecture);
    }
    officesByPrefecture[item.prefecture].push(item);
  }

  // 都道府県コードを北→南の標準順へ整列
  const monitoredPrefectures = prefOrder.sort(
    (a, b) => JAPAN_PREFECTURES.indexOf(a) - JAPAN_PREFECTURES.indexOf(b)
  );

  return {
    items,
    monitoredOffices,
    unresolvedOffices,
    monitoredPrefectures,
    officesByPrefecture,
  };
}

export interface QuakeAreaEvaluation {
  hasPointsData: boolean;
  nationwideMaxScale: number;
  monitoredAreaMaxScale: number;
  isMatched: boolean;
  matchedPrefectures: Array<{
    prefecture: string;
    maxScale: number;
    offices: OfficeMaster[];
  }>;
  observedMonitoredPrefectures: Array<{
    prefecture: string;
    maxScale: number;
  }>;
}

/**
 * P2P地震情報 API の地震データ（quake.points）と自社営業所の監視都道府県を照合し、
 * 設定震度以上が自社営業所の所在都道府県で実測されているか評価する。
 */
export function evaluateQuakeAgainstOfficePrefectures(
  quake: any,
  summary: OfficeMonitoringSummary,
  minIntensityScale: number
): QuakeAreaEvaluation {
  const nationwideMaxScale = Number(quake?.earthquake?.maxScale ?? quake?.maxScale ?? 0) || 0;
  const points: any[] = Array.isArray(quake?.points) ? quake.points : [];
  const hasPointsData = points.length > 0;

  const monitoredSet = new Set(summary.monitoredPrefectures);
  const maxScaleByMonitoredPref = new Map<string, number>();

  for (const pt of points) {
    const pref = extractPrefectureFromAddress(pt?.pref) || String(pt?.pref || '').trim();
    const scale = Number(pt?.scale ?? 0) || 0;
    if (!pref || !monitoredSet.has(pref)) continue;
    const prev = maxScaleByMonitoredPref.get(pref) ?? 0;
    if (scale > prev) {
      maxScaleByMonitoredPref.set(pref, scale);
    }
  }

  let monitoredAreaMaxScale = 0;
  const observedMonitoredPrefectures: Array<{ prefecture: string; maxScale: number }> = [];
  const matchedPrefectures: Array<{ prefecture: string; maxScale: number; offices: OfficeMaster[] }> = [];

  for (const [prefecture, maxScale] of maxScaleByMonitoredPref.entries()) {
    if (maxScale > monitoredAreaMaxScale) {
      monitoredAreaMaxScale = maxScale;
    }
    observedMonitoredPrefectures.push({ prefecture, maxScale });
    if (maxScale >= minIntensityScale) {
      const offices = (summary.officesByPrefecture[prefecture] || []).map((x) => x.office);
      matchedPrefectures.push({ prefecture, maxScale, offices });
    }
  }

  observedMonitoredPrefectures.sort((a, b) => b.maxScale - a.maxScale);
  matchedPrefectures.sort((a, b) => b.maxScale - a.maxScale);

  return {
    hasPointsData,
    nationwideMaxScale,
    monitoredAreaMaxScale,
    isMatched: matchedPrefectures.length > 0,
    matchedPrefectures,
    observedMonitoredPrefectures,
  };
}

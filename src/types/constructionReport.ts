import { SiteStatus } from './site';
import { ReportApprovalRecord } from './index';

export type ConstructionStepColor =
  | 'slate'
  | 'amber'
  | 'sky'
  | 'indigo'
  | 'emerald'
  | 'teal'
  | 'rose'
  | 'violet';

/**
 * EG施工工程ステップマスター（管理画面からカスタマイズ可能）
 * DB明細には code のみを保存することでデータ肥大化を防止する
 */
export interface ConstructionEgStepMaster {
  id: string;
  code: string;                 // 永続化キー (例: 'unstarted', 'primary', 'wiring', 'hanging_adjust', 'completed', 'inspected')
  label: string;                // 表示名 (例: '一次工事（枠・本体）')
  shortLabel?: string;          // バッジ短縮名 (例: '一次')
  order: number;                // 工程順序（数値が大きいほど進捗が進んでいる）
  color: ConstructionStepColor; // 表示色
  isCompletedStep: boolean;     // true の場合、現場全体ステータスの「全施工完了」自動判定で完了扱い
  isInspectedStep?: boolean;    // true の場合、自主検査済扱い
  isActive: boolean;
}

export type ConstructionFieldSection = 'header' | 'site' | 'eg';
export type ConstructionFieldType = 'text' | 'textarea' | 'number' | 'select' | 'checkbox' | 'time';

/**
 * 工務日報 入力項目マスター（管理画面から追加・並び替え・ON/OFF可能）
 */
export interface ConstructionReportFieldMaster {
  id: string;
  key: string;                        // 永続化キー
  label: string;                      // 表示ラベル
  section: ConstructionFieldSection;  // 'header'(日報全体) | 'site'(現場単位) | 'eg'(EG単位)
  fieldType: ConstructionFieldType;
  options?: string[];                 // fieldType === 'select' 時の選択肢
  placeholder?: string;
  unit?: string;                      // fieldType === 'number' 時の単位 (例: 'km', '分')
  required: boolean;
  isActive: boolean;
  isSystem?: boolean;                 // 標準項目フラグ（削除不可・ON/OFFとラベル変更は可）
  order: number;
}

/**
 * 工務日報マスター設定全体（管理ページから一元管理）
 */
export interface ConstructionReportMasterConfig {
  egSteps: ConstructionEgStepMaster[];
  fields: ConstructionReportFieldMaster[];
  defaultBreakHours: string; // 例: '1:00'
  updatedAt?: string;
  updatedBy?: string;
}

/**
 * 1台のEGに対する作業者の当日進捗明細（差分行のみ保持して肥大化を防止）
 */
export interface ConstructionEgProgressEntry {
  id?: string;
  reportId?: string;
  workDate: string;          // JST YYYY-MM-DD
  workerId: string;
  workerName?: string;
  siteId: string;
  partId: string;            // SiteMainPart.id
  fittingLabel?: string;     // 建具番号スナップショット（表示補助）
  stepCode: string;          // ConstructionEgStepMaster.code
  stepOrder?: number;
  hasRemainingWork?: boolean;
  remainingNote?: string;
  customValues?: Record<string, string | number | boolean>;
  updatedAt?: string;
}

/**
 * 工務日報内の「入場現場」単位の記録ブロック
 */
export interface ConstructionSiteWorkBlock {
  id: string;
  calendarEventId?: string;
  siteId: string;
  siteCode?: string;
  siteName: string;
  constructionPhase?: 'new' | 'remaining' | 'shukko';
  startTime?: string;        // HH:mm
  endTime?: string;          // HH:mm
  coworkerIds?: string[];    // 同行者ユーザーIDのみ（オブジェクト重複保存を排除）
  statusMode: 'auto' | 'manual';
  autoSiteStatus?: SiteStatus;
  manualSiteStatus?: SiteStatus;
  effectiveSiteStatus: SiteStatus;
  workSummary?: string;
  customValues?: Record<string, string | number | boolean>;
  egEntries: ConstructionEgProgressEntry[];
}

/**
 * 工務日報（DailyReport.constructionData へ格納される軽量構造）
 * ※ 現場の部品全件・図面・添付等は一切コピーせず、ID参照と当日作業差分のみ保持
 */
export interface ConstructionDailyReportData {
  date: string; // JST YYYY-MM-DD
  workStartTime?: string;
  workEndTime?: string;
  breakHours?: string;
  overtimeHours?: string;
  directGo?: boolean;
  directReturn?: boolean;
  customValues?: Record<string, string | number | boolean>;
  siteBlocks: ConstructionSiteWorkBlock[];
  generalNote?: string;
  submittedAt?: string;
  approvalHistory?: ReportApprovalRecord[];
  isRemanded?: boolean;
  remandedAt?: string;
  remandedBy?: string;
  feedbackComment?: string;
}

/**
 * 現場管理側で表示する EG 単位の最新集約進捗（複数作業者の個別登録を集約した結果）
 */
export interface SiteEgAggregatedProgress {
  partId: string;
  fittingLabel?: string;
  latestStepCode: string;
  latestStepOrder: number;
  hasRemainingWork: boolean;
  remainingNote?: string;
  lastWorkDate?: string;
  lastWorkerId?: string;
  lastWorkerName?: string;
  lastReportId?: string;
  updatedAt?: string;
  workerLogs: Array<{
    workerId: string;
    workerName: string;
    workDate: string;
    stepCode: string;
    hasRemainingWork?: boolean;
    remainingNote?: string;
    reportId?: string;
    updatedAt?: string;
  }>;
}

/**
 * 現場管理側で表示する 現場単位の最新施工進捗サマリー（読み取り専用・日報が唯一の正）
 */
export interface SiteConstructionProgressSummary {
  siteId: string;
  derivedSiteStatus: SiteStatus;
  statusSource: 'auto' | 'manual';
  manualSiteStatus?: SiteStatus;
  statusUpdatedAt?: string;
  statusUpdatedById?: string;
  statusUpdatedByName?: string;
  statusReportId?: string;
  statusWorkDate?: string;
  completedEgCount: number;
  totalEgCount: number;
  egProgressMap: Record<string, SiteEgAggregatedProgress>;
}

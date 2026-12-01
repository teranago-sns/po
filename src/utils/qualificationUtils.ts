import { User } from '../types';
import {
  QualificationExpiryAlertLevel,
  QualificationFile,
  QualificationMaster,
  QualificationStatus,
  UserQualification,
} from '../types/qualifications';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * 資格管理者権限の判定（システム管理者または canManageQualifications フラグ保持者）
 */
export function isQualificationManager(user?: User | null): boolean {
  if (!user) return false;
  return (
    user.isAdmin === true ||
    user.role === 'admin' ||
    user.canManageQualifications === true ||
    (user as any).can_manage_qualifications === true ||
    (user as any).can_manage_qualifications === 1
  );
}

/**
 * 日本標準時 (JST / UTC+9) における今日の日付文字列 (YYYY-MM-DD) を返す
 */
export function getJstTodayDateString(): string {
  const jstNow = new Date(Date.now() + JST_OFFSET_MS);
  const y = jstNow.getUTCFullYear();
  const m = String(jstNow.getUTCMonth() + 1).padStart(2, '0');
  const d = String(jstNow.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * YYYY-MM-DD 形式の日付文字列を JST 00:00:00 のエポックミリ秒へ変換
 */
export function parseJstDateToMs(dateStr?: string | null): number | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const parsed = Date.parse(`${match[1]}-${match[2]}-${match[3]}T00:00:00+09:00`);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * 日付文字列を YYYY-MM-DD に正規化（ISO日時文字列や SQL DATE 出力を吸収）
 */
export function normalizeDateInput(val?: string | null): string {
  if (!val || typeof val !== 'string') return '';
  const match = val.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

/**
 * JST 基準で有効期限までの残日数とアラートレベルを算出
 */
export function evaluateQualificationExpiry(
  expiryDate?: string | null,
  status?: QualificationStatus
): {
  daysUntilExpiry: number | null;
  alertLevel: QualificationExpiryAlertLevel;
} {
  if (status === 'suspended') {
    const expMs = parseJstDateToMs(expiryDate);
    const todayMs = parseJstDateToMs(getJstTodayDateString());
    const days = expMs !== null && todayMs !== null ? Math.round((expMs - todayMs) / MS_PER_DAY) : null;
    return { daysUntilExpiry: days, alertLevel: 'none' };
  }

  const expMs = parseJstDateToMs(expiryDate);
  if (expMs === null) {
    if (status === 'expired') {
      return { daysUntilExpiry: null, alertLevel: 'expired' };
    }
    return { daysUntilExpiry: null, alertLevel: 'valid' };
  }

  const todayMs = parseJstDateToMs(getJstTodayDateString())!;
  const daysUntilExpiry = Math.round((expMs - todayMs) / MS_PER_DAY);

  if (daysUntilExpiry < 0 || status === 'expired') {
    return { daysUntilExpiry, alertLevel: 'expired' };
  }
  if (daysUntilExpiry <= 30) {
    return { daysUntilExpiry, alertLevel: 'within_30' };
  }
  if (daysUntilExpiry <= 90) {
    return { daysUntilExpiry, alertLevel: 'within_90' };
  }
  return { daysUntilExpiry, alertLevel: 'valid' };
}

/**
 * APIレスポンスの QualificationMaster を正規化（camelCase / snake_case 両対応）
 */
export function normalizeQualificationMaster(raw: any): QualificationMaster {
  return {
    id: String(raw?.id ?? ''),
    name: String(raw?.name ?? ''),
    category: raw?.category ? String(raw.category) : '',
    issuer: raw?.issuer ? String(raw.issuer) : '',
    hasExpiry: Boolean(raw?.hasExpiry ?? raw?.has_expiry ?? false),
    renewalNote: raw?.renewalNote ?? raw?.renewal_note ?? '',
    sortOrder: Number(raw?.sortOrder ?? raw?.sort_order ?? 0) || 0,
    isActive: raw?.isActive !== undefined
      ? Boolean(raw.isActive)
      : raw?.is_active !== undefined
      ? Boolean(raw.is_active)
      : true,
    createdAt: raw?.createdAt ?? raw?.created_at ?? undefined,
    updatedAt: raw?.updatedAt ?? raw?.updated_at ?? undefined,
  };
}

/**
 * APIレスポンスの QualificationFile を正規化
 */
export function normalizeQualificationFile(raw: any): QualificationFile {
  return {
    id: String(raw?.id ?? ''),
    userQualificationId: String(raw?.userQualificationId ?? raw?.user_qualification_id ?? ''),
    fileName: String(raw?.fileName ?? raw?.file_name ?? 'file'),
    mimeType: raw?.mimeType ?? raw?.mime_type ?? undefined,
    fileSize:
      raw?.fileSize !== undefined && raw?.fileSize !== null
        ? Number(raw.fileSize)
        : raw?.file_size !== undefined && raw?.file_size !== null
        ? Number(raw.file_size)
        : undefined,
    uploadedBy: raw?.uploadedBy ?? raw?.uploaded_by ?? undefined,
    uploadedAt: raw?.uploadedAt ?? raw?.uploaded_at ?? undefined,
  };
}

/**
 * APIレスポンスの UserQualification を正規化
 */
export function normalizeUserQualification(raw: any): UserQualification {
  const statusRaw = String(raw?.status ?? 'valid').toLowerCase();
  const status: QualificationStatus =
    statusRaw === 'expired' || statusRaw === 'suspended' ? statusRaw : 'valid';
  const acquiredDate = normalizeDateInput(raw?.acquiredDate ?? raw?.acquired_date) || null;
  const expiryDate = normalizeDateInput(raw?.expiryDate ?? raw?.expiry_date) || null;
  const evaluated = evaluateQualificationExpiry(expiryDate, status);

  const files: QualificationFile[] = Array.isArray(raw?.files)
    ? raw.files.map(normalizeQualificationFile)
    : [];

  return {
    id: String(raw?.id ?? ''),
    userId: String(raw?.userId ?? raw?.user_id ?? ''),
    qualificationId: String(raw?.qualificationId ?? raw?.qualification_id ?? ''),
    qualificationName: raw?.qualificationName ?? raw?.qualification_name ?? undefined,
    qualificationCategory: raw?.qualificationCategory ?? raw?.qualification_category ?? undefined,
    qualificationIssuer: raw?.qualificationIssuer ?? raw?.qualification_issuer ?? undefined,
    hasExpiry:
      raw?.hasExpiry !== undefined
        ? Boolean(raw.hasExpiry)
        : raw?.has_expiry !== undefined
        ? Boolean(raw.has_expiry)
        : undefined,
    renewalNote: raw?.renewalNote ?? raw?.renewal_note ?? undefined,
    certificateNumber: raw?.certificateNumber ?? raw?.certificate_number ?? '',
    acquiredDate,
    expiryDate,
    status,
    storageLocation: raw?.storageLocation ?? raw?.storage_location ?? '',
    notes: raw?.notes ?? '',
    createdBy: raw?.createdBy ?? raw?.created_by ?? undefined,
    createdAt: raw?.createdAt ?? raw?.created_at ?? undefined,
    updatedAt: raw?.updatedAt ?? raw?.updated_at ?? undefined,
    files,
    expiryAlertLevel: evaluated.alertLevel,
    daysUntilExpiry: evaluated.daysUntilExpiry,
  };
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isPreviewableFile(fileName: string, mimeType?: string): 'pdf' | 'image' | 'other' {
  const mime = (mimeType || '').toLowerCase();
  const lower = (fileName || '').toLowerCase();
  if (mime.includes('pdf') || lower.endsWith('.pdf')) return 'pdf';
  if (
    mime.startsWith('image/') ||
    /\.(png|jpe?g|gif|webp|bmp)$/i.test(lower)
  ) {
    return 'image';
  }
  return 'other';
}

export function formatDateJp(dateStr?: string | null): string {
  const norm = normalizeDateInput(dateStr);
  if (!norm) return '—';
  return norm.replace(/-/g, '/');
}

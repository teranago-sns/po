export type QualificationStatus = 'valid' | 'expired' | 'suspended';

export type QualificationExpiryAlertLevel =
  | 'expired'
  | 'within_30'
  | 'within_90'
  | 'valid'
  | 'none';

export interface QualificationMaster {
  id: string;
  name: string;
  category?: string;
  issuer?: string;
  hasExpiry: boolean;
  renewalNote?: string;
  sortOrder: number;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface QualificationFile {
  id: string;
  userQualificationId: string;
  fileName: string;
  mimeType?: string;
  fileSize?: number;
  uploadedBy?: string;
  uploadedAt?: string;
}

export interface UserQualification {
  id: string;
  userId: string;
  qualificationId: string;
  qualificationName?: string;
  qualificationCategory?: string;
  qualificationIssuer?: string;
  hasExpiry?: boolean;
  renewalNote?: string;
  certificateNumber?: string;
  acquiredDate?: string | null;
  expiryDate?: string | null;
  status: QualificationStatus;
  storageLocation?: string;
  notes?: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
  files: QualificationFile[];
  expiryAlertLevel?: QualificationExpiryAlertLevel;
  daysUntilExpiry?: number | null;
}

export interface ExpiringQualificationsCounts {
  expired: number;
  within30: number;
  within90: number;
  total: number;
}

export interface ExpiringQualificationsResponse {
  items: UserQualification[];
  counts: ExpiringQualificationsCounts;
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Award,
  Upload,
  FileText,
  Trash2,
  Search,
  AlertCircle,
  Loader2,
  Calendar,
  MapPin,
  Info,
} from 'lucide-react';
import { DivisionMaster, OfficeMaster, User } from '../../types';
import {
  QualificationMaster,
  QualificationStatus,
  UserQualification,
} from '../../types/qualifications';
import { formatFileSize, normalizeDateInput } from '../../utils/qualificationUtils';
import { getUserDivisionName, getUserOfficeName } from '../../utils/masterResolver';
import { sortUsersByDivision } from '../../utils/userSort';

export interface QualificationFormValues {
  userId: string;
  qualificationId: string;
  certificateNumber: string;
  acquiredDate: string;
  expiryDate: string;
  status: QualificationStatus;
  storageLocation: string;
  notes: string;
}

interface QualificationFormModalProps {
  isOpen: boolean;
  editingRecord: UserQualification | null;
  masters: QualificationMaster[];
  allUsers: User[];
  offices: OfficeMaster[];
  divisions: DivisionMaster[];
  isSubmitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (values: QualificationFormValues, newFiles: File[]) => Promise<void>;
}

const ACCEPTED_FILE_TYPES = '.pdf,.png,.jpg,.jpeg,.webp,.gif';
const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

export const QualificationFormModal: React.FC<QualificationFormModalProps> = ({
  isOpen,
  editingRecord,
  masters,
  allUsers,
  offices,
  divisions,
  isSubmitting,
  errorMessage,
  onClose,
  onSubmit,
}) => {
  const [userId, setUserId] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [qualificationId, setQualificationId] = useState('');
  const [certificateNumber, setCertificateNumber] = useState('');
  const [acquiredDate, setAcquiredDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [status, setStatus] = useState<QualificationStatus>('valid');
  const [storageLocation, setStorageLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeMasters = useMemo(() => {
    const base = masters.filter((m) => m.isActive || m.id === editingRecord?.qualificationId);
    return [...base].sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name, 'ja'));
  }, [masters, editingRecord]);

  const sortedUsers = useMemo(
    () => sortUsersByDivision(allUsers, divisions),
    [allUsers, divisions]
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return sortedUsers;
    return sortedUsers.filter((u) => {
      const officeName = getUserOfficeName(u, offices).toLowerCase();
      const divName = getUserDivisionName(u, divisions).toLowerCase();
      return (
        u.name.toLowerCase().includes(q) ||
        (u.kanaName || '').toLowerCase().includes(q) ||
        officeName.includes(q) ||
        divName.includes(q)
      );
    });
  }, [sortedUsers, userSearch, offices, divisions]);

  const selectedMaster = useMemo(
    () => activeMasters.find((m) => m.id === qualificationId) || null,
    [activeMasters, qualificationId]
  );

  useEffect(() => {
    if (!isOpen) return;
    setLocalError(null);
    setPendingFiles([]);
    setUserSearch('');
    if (editingRecord) {
      setUserId(editingRecord.userId);
      setQualificationId(editingRecord.qualificationId);
      setCertificateNumber(editingRecord.certificateNumber || '');
      setAcquiredDate(normalizeDateInput(editingRecord.acquiredDate));
      setExpiryDate(normalizeDateInput(editingRecord.expiryDate));
      setStatus(editingRecord.status || 'valid');
      setStorageLocation(editingRecord.storageLocation || '');
      setNotes(editingRecord.notes || '');
    } else {
      setUserId('');
      setQualificationId(activeMasters[0]?.id || '');
      setCertificateNumber('');
      setAcquiredDate('');
      setExpiryDate('');
      setStatus('valid');
      setStorageLocation('');
      setNotes('');
    }
  }, [isOpen, editingRecord]);

  if (!isOpen) return null;

  const appendFiles = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    const valid: File[] = [];
    for (const f of arr) {
      const extOk = /\.(pdf|png|jpe?g|webp|gif)$/i.test(f.name);
      if (!extOk) {
        setLocalError(`「${f.name}」は対応していない形式です（PDF・PNG・JPG・WebP・GIF のみ対応）。`);
        continue;
      }
      if (f.size > MAX_FILE_SIZE_BYTES) {
        setLocalError(`「${f.name}」は 20MB を超えています。`);
        continue;
      }
      valid.push(f);
    }
    if (valid.length > 0) {
      setLocalError(null);
      setPendingFiles((prev) => [...prev, ...valid]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) {
      setLocalError('保有者（社員）を選択してください。');
      return;
    }
    if (!qualificationId) {
      setLocalError('資格マスタを選択してください。');
      return;
    }
    if (acquiredDate && expiryDate && expiryDate < acquiredDate) {
      setLocalError('有効期限は取得日以降の日付を指定してください。');
      return;
    }
    setLocalError(null);
    await onSubmit(
      {
        userId,
        qualificationId,
        certificateNumber: certificateNumber.trim(),
        acquiredDate,
        expiryDate,
        status,
        storageLocation: storageLocation.trim(),
        notes: notes.trim(),
      },
      pendingFiles
    );
  };

  const displayError = localError || errorMessage;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 border border-emerald-200 flex items-center justify-center shrink-0">
              <Award className="w-5 h-5 text-emerald-700" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-slate-900 truncate">
                {editingRecord ? '保有資格レコードの編集' : '保有資格の新規登録'}
              </h2>
              <p className="text-xs text-slate-500">
                1人 × 1資格 × 1証書単位で台帳に登録します
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {displayError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{displayError}</span>
            </div>
          )}

          {/* 保有者 */}
          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              保有者（社員） <span className="text-rose-600">*</span>
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="氏名・拠点・部署で候補を絞り込み..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-t-xl focus:outline-none focus:bg-white focus:border-emerald-500"
              />
            </div>
            <select
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              required
              className="w-full px-3 py-2 text-sm font-semibold text-slate-800 bg-white border border-t-0 border-slate-200 rounded-b-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="">保有者を選択してください</option>
              {filteredUsers.map((u) => {
                const off = getUserOfficeName(u, offices);
                const div = getUserDivisionName(u, divisions);
                const label = [off, div].filter(Boolean).join(' / ');
                return (
                  <option key={u.id} value={u.id}>
                    {u.name}
                    {label ? `（${label}）` : ''}
                  </option>
                );
              })}
            </select>
          </div>

          {/* 資格マスタ */}
          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">
              資格（資格マスタ） <span className="text-rose-600">*</span>
            </label>
            <select
              value={qualificationId}
              onChange={(e) => setQualificationId(e.target.value)}
              required
              className="w-full px-3 py-2.5 text-sm font-semibold text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="">資格を選択してください</option>
              {activeMasters.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.category ? ` [${m.category}]` : ''}
                  {!m.isActive ? ' (無効マスタ)' : ''}
                </option>
              ))}
            </select>
            {selectedMaster && (
              <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80 text-[11px] text-emerald-900 space-y-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
                  <span className="inline-flex items-center gap-1">
                    <Info className="w-3.5 h-3.5 text-emerald-600" />
                    有効期限: {selectedMaster.hasExpiry ? 'あり（期限日の入力を推奨）' : 'なし（終身・更新不要）'}
                  </span>
                  {selectedMaster.issuer && (
                    <span className="text-emerald-700">発行機関: {selectedMaster.issuer}</span>
                  )}
                </div>
                {selectedMaster.renewalNote && (
                  <p className="text-emerald-800 leading-snug">
                    更新要件メモ: {selectedMaster.renewalNote}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 資格番号 & 状態 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-extrabold text-slate-700">
                資格番号・登録番号
              </label>
              <input
                type="text"
                value={certificateNumber}
                onChange={(e) => setCertificateNumber(e.target.value)}
                placeholder="例: 愛知県 第12345号"
                className="w-full px-3 py-2 text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-extrabold text-slate-700">状態</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as QualificationStatus)}
                className="w-full px-3 py-2 text-sm font-semibold text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                <option value="valid">有効</option>
                <option value="expired">期限切れ</option>
                <option value="suspended">停止・失効</option>
              </select>
            </div>
          </div>

          {/* 取得日 & 有効期限 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-xs font-extrabold text-slate-700">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                取得日・交付日
              </label>
              <input
                type="date"
                value={acquiredDate}
                onChange={(e) => setAcquiredDate(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-xs font-extrabold text-slate-700">
                <Calendar className="w-3.5 h-3.5 text-amber-500" />
                有効期限
                {selectedMaster?.hasExpiry && (
                  <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                    期限あり資格
                  </span>
                )}
              </label>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* 原本の保管場所 */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-extrabold text-slate-700">
              <MapPin className="w-3.5 h-3.5 text-slate-400" />
              原本の保管場所（任意）
            </label>
            <input
              type="text"
              value={storageLocation}
              onChange={(e) => setStorageLocation(e.target.value)}
              placeholder="例: 本人携帯 / 本社総務キャビネットA-2"
              className="w-full px-3 py-2 text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* 備考 */}
          <div className="space-y-1.5">
            <label className="block text-xs font-extrabold text-slate-700">備考</label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="更新予定・講習受講状況・特記事項など"
              className="w-full px-3 py-2 text-sm text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-y"
            />
          </div>

          {/* 写しファイル添付（追加） */}
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-extrabold text-slate-700">
                {editingRecord ? '資格証の写しを追加添付（任意）' : '資格証の写しを添付（PDF・画像 / 複数可）'}
              </label>
              <span className="text-[10px] text-slate-400">
                非公開ストレージに保存・本人と資格管理者のみ閲覧可能
              </span>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  appendFiles(e.dataTransfer.files);
                }
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                isDragging
                  ? 'border-emerald-500 bg-emerald-50'
                  : 'border-slate-300 bg-slate-50/70 hover:border-emerald-400 hover:bg-emerald-50/40'
              }`}
            >
              <Upload className="w-5 h-5 text-emerald-600 mx-auto mb-1.5" />
              <p className="text-xs font-bold text-slate-700">
                ここにPDF・画像をドラッグ＆ドロップ、またはクリックして選択
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                PDF / PNG / JPG / WebP / GIF（1ファイル最大 20MB）
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_FILE_TYPES}
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    appendFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
                className="hidden"
              />
            </div>

            {pendingFiles.length > 0 && (
              <ul className="space-y-1.5">
                {pendingFiles.map((file, idx) => (
                  <li
                    key={`${file.name}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-50/70 border border-emerald-200 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="font-bold text-slate-800 truncate">{file.name}</span>
                      <span className="text-[11px] text-slate-500 shrink-0">
                        ({formatFileSize(file.size)})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer shrink-0"
                      title="添付を取り消し"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 text-xs font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl shadow-sm transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{editingRecord ? '変更を保存' : '台帳に登録'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

import React, { useEffect, useRef, useState, Suspense, lazy } from 'react';
import {
  X,
  Award,
  Download,
  Eye,
  Upload,
  RefreshCw,
  Trash2,
  Edit2,
  FileText,
  Image as ImageIcon,
  ShieldCheck,
  Calendar,
  MapPin,
  AlertTriangle,
  Loader2,
  Info,
  Printer,
} from 'lucide-react';
import { API_BASE_URL } from '../../config/api';
import { DivisionMaster, OfficeMaster, User } from '../../types';
import {
  QualificationFile,
  QualificationMaster,
  UserQualification,
} from '../../types/qualifications';
import {
  formatDateJp,
  formatFileSize,
  isPreviewableFile,
} from '../../utils/qualificationUtils';
import { getUserDivisionName, getUserOfficeName } from '../../utils/masterResolver';
import { getAvatarUrl, handleAvatarError } from '../../utils/avatar';
import { ConfirmModal, ConfirmModalState } from '../ConfirmModal';
import { PreviewLoadingState } from '../preview/PreviewLoadingState';
import { PreviewErrorBoundary } from '../preview/PreviewErrorBoundary';

const PdfViewer = lazy(() => import('../preview/PdfViewer').then((m) => ({ default: m.PdfViewer })));

interface QualificationDetailModalProps {
  record: UserQualification | null;
  master?: QualificationMaster | null;
  holder?: User | null;
  allUsers: User[];
  offices: OfficeMaster[];
  divisions: DivisionMaster[];
  canManage: boolean;
  onClose: () => void;
  onEdit: (record: UserQualification) => void;
  onPrintCertificate?: (record: UserQualification) => void;
  onDeleteRecord: (record: UserQualification) => Promise<void>;
  onUploadFiles: (recordId: string, files: File[]) => Promise<void>;
  onReplaceFile: (recordId: string, fileId: string, file: File) => Promise<void>;
  onDeleteFile: (recordId: string, fileId: string) => Promise<void>;
}

const ACCEPTED_FILE_TYPES = '.pdf,.png,.jpg,.jpeg,.webp,.gif';

export const QualificationDetailModal: React.FC<QualificationDetailModalProps> = ({
  record,
  master,
  holder,
  allUsers,
  offices,
  divisions,
  canManage,
  onClose,
  onEdit,
  onPrintCertificate,
  onDeleteRecord,
  onUploadFiles,
  onReplaceFile,
  onDeleteFile,
}) => {
  const [previewState, setPreviewState] = useState<{
    file: QualificationFile;
    blob: Blob;
    blobUrl: string;
    kind: 'pdf' | 'image';
  } | null>(null);
  const [loadingFileId, setLoadingFileId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [replaceTargetFile, setReplaceTargetFile] = useState<QualificationFile | null>(null);
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>({
    isOpen: false,
    title: '',
    message: '',
  });

  const addFileInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);

  // Clean up Blob URLs on preview change / unmount
  useEffect(() => {
    return () => {
      if (previewState?.blobUrl) {
        URL.revokeObjectURL(previewState.blobUrl);
      }
    };
  }, [previewState]);

  useEffect(() => {
    setActionError(null);
    setPreviewState((prev) => {
      if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
      return null;
    });
  }, [record?.id]);

  if (!record) return null;

  const creatorName = record.createdBy
    ? allUsers.find((u) => u.id === record.createdBy)?.name || record.createdBy
    : '—';

  const qualName = record.qualificationName || master?.name || '名称未設定';
  const qualCategory = record.qualificationCategory || master?.category || '';
  const qualIssuer = record.qualificationIssuer || master?.issuer || '';
  const renewalNote = record.renewalNote || master?.renewalNote || '';

  const holderOffice = holder ? getUserOfficeName(holder, offices) : '';
  const holderDivision = holder ? getUserDivisionName(holder, divisions) : '';

  const handlePreviewFile = async (file: QualificationFile) => {
    const kind = isPreviewableFile(file.fileName, file.mimeType);
    if (kind === 'other') {
      await handleDownloadFile(file);
      return;
    }
    setLoadingFileId(file.id);
    setActionError(null);
    try {
      const res = await fetch(
        `${API_BASE_URL}/qualifications/${encodeURIComponent(record.id)}/files/${encodeURIComponent(file.id)}/download?inline=1`
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `ファイルの取得に失敗しました (${res.status})`);
      }
      const blob = await res.blob();
      const blobUrl = kind === 'image' ? URL.createObjectURL(blob) : '';
      setPreviewState((prev) => {
        if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
        return { file, blob, blobUrl, kind };
      });
    } catch (err: any) {
      setActionError(err?.message || 'プレビューの読み込みに失敗しました。');
    } finally {
      setLoadingFileId(null);
    }
  };

  const handleDownloadFile = async (file: QualificationFile) => {
    setLoadingFileId(file.id);
    setActionError(null);
    try {
      const res = await fetch(
        `${API_BASE_URL}/qualifications/${encodeURIComponent(record.id)}/files/${encodeURIComponent(file.id)}/download`
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `ダウンロードに失敗しました (${res.status})`);
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = file.fileName || 'certificate';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch (err: any) {
      setActionError(err?.message || 'ダウンロードに失敗しました。');
    } finally {
      setLoadingFileId(null);
    }
  };

  const handleAddFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setBusyAction('upload');
    setActionError(null);
    try {
      await onUploadFiles(record.id, files);
    } catch (err: any) {
      setActionError(err?.message || '写しのアップロードに失敗しました。');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTriggerReplace = (file: QualificationFile) => {
    setReplaceTargetFile(file);
    replaceFileInputRef.current?.click();
  };

  const handleReplaceFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    e.target.value = '';
    if (!selected || !replaceTargetFile) return;

    const target = replaceTargetFile;
    setConfirmModal({
      isOpen: true,
      title: '資格証の写しを差し替え',
      message: `「${target.fileName}」を新しいファイル「${selected.name}」で差し替えますか？\n\n※ 差し替えを実行すると、旧ファイルはサーバーから完全に物理削除され復元できません。`,
      confirmText: '差し替えて旧ファイルを削除',
      cancelText: 'キャンセル',
      type: 'warning',
      onConfirm: async () => {
        setBusyAction(`replace-${target.id}`);
        setActionError(null);
        try {
          if (previewState?.file.id === target.id) {
            URL.revokeObjectURL(previewState.blobUrl);
            setPreviewState(null);
          }
          await onReplaceFile(record.id, target.id, selected);
        } catch (err: any) {
          setActionError(err?.message || '写しの差し替えに失敗しました。');
        } finally {
          setBusyAction(null);
          setReplaceTargetFile(null);
        }
      },
    });
  };

  const handleRequestDeleteFile = (file: QualificationFile) => {
    setConfirmModal({
      isOpen: true,
      title: '資格証の写しを完全削除',
      message: `「${file.fileName}」を削除しますか？\n\n※ 個人情報保護のため、サーバー上の実体ファイルも含めて完全に物理削除されます（復元不可）。`,
      confirmText: '完全に削除する',
      cancelText: 'キャンセル',
      type: 'danger',
      onConfirm: async () => {
        setBusyAction(`delete-${file.id}`);
        setActionError(null);
        try {
          if (previewState?.file.id === file.id) {
            URL.revokeObjectURL(previewState.blobUrl);
            setPreviewState(null);
          }
          await onDeleteFile(record.id, file.id);
        } catch (err: any) {
          setActionError(err?.message || '写しの削除に失敗しました。');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const handleRequestDeleteRecord = () => {
    const fileCount = record.files?.length || 0;
    setConfirmModal({
      isOpen: true,
      title: '保有資格レコードを無効化（削除）',
      message: `${holder?.name || '対象社員'} さんの「${qualName}」を台帳から無効化しますか？\n\n・台帳レコードは監査履歴として無効化（論理削除）されます。${
        fileCount > 0
          ? `\n・紐づいている資格証の写し（${fileCount}件）は、個人情報保護のためサーバーから即座に物理削除されます（復元不可）。`
          : ''
      }`,
      confirmText: '無効化する',
      cancelText: 'キャンセル',
      type: 'danger',
      onConfirm: async () => {
        setBusyAction('delete-record');
        setActionError(null);
        try {
          await onDeleteRecord(record);
        } catch (err: any) {
          setActionError(err?.message || 'レコードの無効化に失敗しました。');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const renderStatusBadge = () => {
    if (record.status === 'suspended') {
      return (
        <span className="px-2.5 py-1 rounded-full text-xs font-extrabold bg-slate-100 text-slate-600 border border-slate-300 whitespace-nowrap">
          停止・失効
        </span>
      );
    }
    if (record.expiryAlertLevel === 'expired') {
      return (
        <span className="px-2.5 py-1 rounded-full text-xs font-extrabold bg-rose-100 text-rose-800 border border-rose-300 whitespace-nowrap">
          期限切れ
          {record.daysUntilExpiry !== null && record.daysUntilExpiry !== undefined && record.daysUntilExpiry < 0
            ? `（${Math.abs(record.daysUntilExpiry)}日超過）`
            : ''}
        </span>
      );
    }
    if (record.expiryAlertLevel === 'within_30') {
      return (
        <span className="px-2.5 py-1 rounded-full text-xs font-extrabold bg-orange-100 text-orange-800 border border-orange-300 whitespace-nowrap">
          期限間近（残り{record.daysUntilExpiry}日）
        </span>
      );
    }
    if (record.expiryAlertLevel === 'within_90') {
      return (
        <span className="px-2.5 py-1 rounded-full text-xs font-extrabold bg-amber-100 text-amber-800 border border-amber-300 whitespace-nowrap">
          90日以内に期限（残り{record.daysUntilExpiry}日）
        </span>
      );
    }
    return (
      <span className="px-2.5 py-1 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300 whitespace-nowrap">
        有効
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-200 flex items-center justify-center shrink-0">
              <Award className="w-5 h-5 text-emerald-700" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-extrabold text-slate-900 truncate">{qualName}</h2>
                {renderStatusBadge()}
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 flex-wrap">
                {qualCategory && (
                  <span className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[11px] font-bold text-slate-700">
                    {qualCategory}
                  </span>
                )}
                {qualIssuer && <span>発行機関: {qualIssuer}</span>}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onPrintCertificate && (
              <button
                type="button"
                onClick={() => onPrintCertificate(record)}
                className="px-3 py-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>確認書 PDF</span>
              </button>
            )}
            {canManage && (
              <button
                type="button"
                onClick={() => onEdit(record)}
                className="px-3 py-1.5 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>編集</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {actionError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{actionError}</span>
            </div>
          )}

          {/* 保有者＆基本情報 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3">
              {holder ? (
                <img
                  src={getAvatarUrl(holder.avatarUrl)}
                  alt={holder.name}
                  onError={handleAvatarError}
                  className="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0"
                />
              ) : (
                <div className="w-11 h-11 rounded-full bg-slate-200 shrink-0" />
              )}
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 block">保有者</span>
                <span className="text-sm font-extrabold text-slate-900 block truncate">
                  {holder?.name || record.userId}
                </span>
                {(holderOffice || holderDivision) && (
                  <span className="text-[11px] text-slate-500 block truncate">
                    {[holderOffice, holderDivision].filter(Boolean).join(' / ')}
                  </span>
                )}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                取得日 / 有効期限
              </span>
              <div className="text-xs text-slate-700 font-semibold">
                取得日: <span className="font-mono font-bold text-slate-900">{formatDateJp(record.acquiredDate)}</span>
              </div>
              <div className="text-xs text-slate-700 font-semibold">
                有効期限:{' '}
                <span
                  className={`font-mono font-extrabold ${
                    record.expiryAlertLevel === 'expired'
                      ? 'text-rose-700'
                      : record.expiryAlertLevel === 'within_30'
                      ? 'text-orange-700'
                      : record.expiryAlertLevel === 'within_90'
                      ? 'text-amber-700'
                      : 'text-slate-900'
                  }`}
                >
                  {record.expiryDate ? formatDateJp(record.expiryDate) : '期限なし'}
                </span>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <span className="text-[11px] font-bold text-slate-500 block">資格番号・保管場所</span>
              <div className="text-xs text-slate-700 font-semibold">
                番号: <span className="font-mono font-bold text-slate-900">{record.certificateNumber || '—'}</span>
              </div>
              <div className="text-xs text-slate-700 font-semibold flex items-center gap-1">
                <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="truncate">{record.storageLocation || '未設定'}</span>
              </div>
            </div>
          </div>

          {/* 更新要件・備考 */}
          {(renewalNote || record.notes) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {renewalNote && (
                <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 text-xs space-y-1">
                  <div className="font-extrabold text-amber-900 flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-amber-600" />
                    更新・講習の要件メモ（資格マスタ）
                  </div>
                  <p className="text-amber-900/90 whitespace-pre-wrap leading-relaxed">{renewalNote}</p>
                </div>
              )}
              {record.notes && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <div className="font-extrabold text-slate-700">備考</div>
                  <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{record.notes}</p>
                </div>
              )}
            </div>
          )}

          {/* 資格証の写しセクション */}
          <div className="space-y-3 pt-2 border-t border-slate-200">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-extrabold text-slate-900">
                  資格証の写し（{record.files?.length || 0}件）
                </h3>
                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  専用非公開ストレージ・権限検証配信
                </span>
              </div>

              {canManage && (
                <div>
                  <button
                    type="button"
                    disabled={busyAction === 'upload'}
                    onClick={() => addFileInputRef.current?.click()}
                    className="px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {busyAction === 'upload' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>写しを追加</span>
                  </button>
                  <input
                    ref={addFileInputRef}
                    type="file"
                    multiple
                    accept={ACCEPTED_FILE_TYPES}
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        handleAddFiles(e.target.files);
                        e.target.value = '';
                      }
                    }}
                    className="hidden"
                  />
                  <input
                    ref={replaceFileInputRef}
                    type="file"
                    accept={ACCEPTED_FILE_TYPES}
                    onChange={handleReplaceFileSelected}
                    className="hidden"
                  />
                </div>
              )}
            </div>

            {/* Drop zone for managers */}
            {canManage && (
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
                    handleAddFiles(e.dataTransfer.files);
                  }
                }}
                className={`border-2 border-dashed rounded-xl px-4 py-2.5 text-center text-xs transition-colors ${
                  isDragging
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-800 font-bold'
                    : 'border-slate-200 bg-slate-50/50 text-slate-500'
                }`}
              >
                PDF・画像をここへドラッグ＆ドロップして写しを追加できます（差し替え・削除時は旧ファイルをサーバーから物理削除）
              </div>
            )}

            {(!record.files || record.files.length === 0) ? (
              <div className="p-6 text-center rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                資格証の写しはまだ添付されていません。
              </div>
            ) : (
              <div className="space-y-2">
                {record.files.map((file) => {
                  const kind = isPreviewableFile(file.fileName, file.mimeType);
                  const isBusy = loadingFileId === file.id || busyAction === `replace-${file.id}` || busyAction === `delete-${file.id}`;
                  const isActivePreview = previewState?.file.id === file.id;
                  return (
                    <div
                      key={file.id}
                      className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        isActivePreview
                          ? 'bg-emerald-50/70 border-emerald-300'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                          {kind === 'image' ? (
                            <ImageIcon className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <FileText className="w-4 h-4 text-rose-600" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-slate-800 truncate">
                            {file.fileName}
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-2 flex-wrap">
                            {file.fileSize ? <span>{formatFileSize(file.fileSize)}</span> : null}
                            {file.uploadedAt ? (
                              <span>登録: {formatDateJp(file.uploadedAt)}</span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        {kind !== 'other' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handlePreviewFile(file)}
                            className="px-2.5 py-1.5 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            {loadingFileId === file.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                            <span>プレビュー</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDownloadFile(file)}
                          className="px-2.5 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>DL</span>
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleTriggerReplace(file)}
                              className="px-2.5 py-1.5 text-xs font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>差し替え</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRequestDeleteFile(file)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg border border-transparent hover:border-rose-200 transition-colors cursor-pointer disabled:opacity-50"
                              title="写しを完全削除"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Authenticated Inline Preview Panel */}
            {previewState && (
              <div className="rounded-xl border border-slate-300 bg-slate-900/5 overflow-hidden">
                <div className="px-4 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 truncate">
                    プレビュー: {previewState.file.fileName}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(previewState.blobUrl);
                      setPreviewState(null);
                    }}
                    className="text-xs font-bold text-slate-500 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                  >
                    プレビューを閉じる
                  </button>
                </div>
                <div className={previewState.kind === 'image' ? 'p-3 bg-slate-800/5 flex justify-center' : 'h-[540px] flex flex-col'}>
                  {previewState.kind === 'image' ? (
                    <img
                      src={previewState.blobUrl}
                      alt={previewState.file.fileName}
                      className="max-h-[460px] w-auto object-contain rounded-lg shadow-sm bg-white"
                    />
                  ) : (
                    <PreviewErrorBoundary
                      resetKey={previewState.file.id}
                      fileName={previewState.file.fileName}
                      onDownload={() => handleDownloadFile(previewState.file)}
                    >
                      <Suspense
                        fallback={
                          <PreviewLoadingState
                            title="PDFビューアーを起動中..."
                            subtitle="必要なモジュールを読み込んでいます"
                            accentClass="text-rose-600"
                            barClass="bg-rose-600"
                          />
                        }
                      >
                        <PdfViewer
                          blob={previewState.blob}
                          fileName={previewState.file.fileName}
                          onDownload={() => handleDownloadFile(previewState.file)}
                          className="w-full h-full"
                        />
                      </Suspense>
                    </PreviewErrorBoundary>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Footer meta & delete action */}
          <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[11px] text-slate-500">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>登録者: {creatorName}</span>
              {record.createdAt && <span>登録日: {formatDateJp(record.createdAt)}</span>}
              {record.updatedAt && <span>最終更新: {formatDateJp(record.updatedAt)}</span>}
            </div>
            {canManage && (
              <button
                type="button"
                disabled={busyAction === 'delete-record'}
                onClick={handleRequestDeleteRecord}
                className="px-3 py-1.5 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer self-start sm:self-auto whitespace-nowrap disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>この台帳レコードを無効化</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <ConfirmModal
        {...confirmModal}
        onClose={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
};

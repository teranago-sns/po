import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  ArrowLeftRight,
  Calendar,
  FileText,
  Loader2,
  Printer,
  RotateCw,
  X,
} from 'lucide-react';
import { API_BASE_URL } from '../../config/api';
import { DivisionMaster, OfficeMaster, User } from '../../types';
import {
  QualificationFile,
  QualificationMaster,
  UserQualification,
} from '../../types/qualifications';
import { getUserDivisionName, getUserOfficeName } from '../../utils/masterResolver';

export interface QualificationCertificatePrintModalProps {
  isOpen: boolean;
  records: UserQualification[];
  masters: QualificationMaster[];
  allUsers: User[];
  offices: OfficeMaster[];
  divisions: DivisionMaster[];
  onClose: () => void;
}

interface ResolvedImageCandidate {
  id: string;
  fileId: string;
  label: string;
  fileName: string;
  src: string;
  isObjectUrl: boolean;
}

interface PageItemState {
  recordId: string;
  record: UserQualification;
  qualName: string;
  isDriverLicense: boolean;
  holderName: string;
  affiliation: string;
  candidates: ResolvedImageCandidate[];
  frontCandidateId: string;
  backCandidateId: string;
  frontRotation: number; // 0 | 90 | 180 | 270
  backRotation: number; // 0 | 90 | 180 | 270
  isLoading: boolean;
  error?: string | null;
}

type TitleMode = 'auto' | 'driver_license' | 'custom';

let pdfWorkerReady = false;

function ensurePdfWorker(): void {
  if (pdfWorkerReady) return;
  if (typeof window !== 'undefined' && pdfWorkerUrl) {
    try {
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(pdfWorkerUrl, window.location.href).href;
    } catch {
      pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    }
  }
  pdfWorkerReady = true;
}

function resolvePdfCMapUrl(): string {
  const rawBase =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.BASE_URL
      ? String((import.meta as any).env.BASE_URL)
      : '/';
  if (typeof window !== 'undefined') {
    try {
      const baseHref = new URL(rawBase, window.location.href).href;
      const normalized = baseHref.endsWith('/') ? baseHref : `${baseHref}/`;
      return new URL('pdfjs/cmaps/', normalized).href;
    } catch {
      // ignore
    }
  }
  return '/pdfjs/cmaps/';
}

/** 日本時間 (JST / UTC+9) の今日の日付 YYYY-MM-DD を取得 */
function getTodayJstYmd(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tokyo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  const jst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const y = jst.getUTCFullYear();
  const m = String(jst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(jst.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** YYYY-MM-DD -> "2026年12月25日" */
function formatSubmissionDateJp(ymd: string): string {
  const m = String(ymd || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return ymd || '';
  return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
}

function isDriverLicenseQualification(qualName: string): boolean {
  const s = String(qualName || '');
  return /運転免許|自動車免許|普通免許|中型免許|大型免許|準中型免許|二輪免許|免許証/.test(s);
}

function isPdfQualificationFile(file: QualificationFile): boolean {
  const mime = String(file.mimeType || '').toLowerCase();
  const name = String(file.fileName || '').toLowerCase();
  return mime.includes('pdf') || name.endsWith('.pdf');
}

function isImageQualificationFile(file: QualificationFile): boolean {
  const mime = String(file.mimeType || '').toLowerCase();
  const name = String(file.fileName || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|bmp)$/i.test(name);
}

/** 添付候補から表・裏の初期選択を自動推定 */
function pickInitialFrontBack(candidates: ResolvedImageCandidate[]): {
  frontId: string;
  backId: string;
} {
  if (candidates.length === 0) return { frontId: '', backId: '' };

  const isFrontHint = (text: string) =>
    /(^|[\s_\-（(【\[])(表|表面|おもて|オモテ|front|omote)([\s_\-）)】\].]|$)/i.test(text) ||
    text.includes('表面') ||
    text.includes('表.');
  const isBackHint = (text: string) =>
    /(^|[\s_\-（(【\[])(裏|裏面|うら|ウラ|back|ura)([\s_\-）)】\].]|$)/i.test(text) ||
    text.includes('裏面') ||
    text.includes('裏.');

  let front = candidates.find((c) => isFrontHint(c.label) || isFrontHint(c.fileName));
  let back = candidates.find(
    (c) => c.id !== front?.id && (isBackHint(c.label) || isBackHint(c.fileName))
  );

  if (!front) {
    front = candidates.find((c) => c.id !== back?.id);
  }
  if (!back && candidates.length >= 2) {
    back = candidates.find((c) => c.id !== front?.id);
  }

  return {
    frontId: front?.id || '',
    backId: back?.id || '',
  };
}

/** PDF Blob を画像候補配列（最大4ページ）へ変換 */
async function renderPdfBlobToImageCandidates(
  blob: Blob,
  file: QualificationFile,
  maxPages = 4
): Promise<ResolvedImageCandidate[]> {
  ensurePdfWorker();
  const arrayBuffer = await blob.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    cMapUrl: resolvePdfCMapUrl(),
    cMapPacked: true,
    useSystemFonts: true,
  });

  const pdfDoc = await loadingTask.promise;
  const results: ResolvedImageCandidate[] = [];
  const total = Math.min(pdfDoc.numPages || 0, maxPages);

  try {
    for (let pageNum = 1; pageNum <= total; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetMaxDim = 1500;
      const scale = Math.min(
        2.2,
        Math.max(1.2, targetMaxDim / Math.max(baseViewport.width, baseViewport.height, 1))
      );
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        viewport,
      } as any).promise;

      const dataUrl = canvas.toDataURL('image/png');
      results.push({
        id: `${file.id}__p${pageNum}`,
        fileId: file.id,
        label: total > 1 ? `${file.fileName} (${pageNum}ページ目)` : file.fileName,
        fileName: file.fileName,
        src: dataUrl,
        isObjectUrl: false,
      });

      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    try {
      await (pdfDoc as any).destroy?.();
    } catch {
      // ignore
    }
    try {
      await loadingTask.destroy();
    } catch {
      // ignore
    }
  }

  return results;
}

/** 回転された画像を Canvas で正規化して DataURL を返すフック（印刷時のレイアウト崩れ防止） */
function useRotatedImageSrc(src: string | undefined, rotation: number): string {
  const [outputSrc, setOutputSrc] = useState<string>(src || '');

  useEffect(() => {
    if (!src) {
      setOutputSrc('');
      return;
    }
    const normRot = ((rotation % 360) + 360) % 360;
    if (normRot === 0) {
      setOutputSrc(src);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        const swap = normRot === 90 || normRot === 270;
        const canvas = document.createElement('canvas');
        canvas.width = swap ? h : w;
        canvas.height = swap ? w : h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setOutputSrc(src);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((normRot * Math.PI) / 180);
        ctx.drawImage(img, -w / 2, -h / 2);
        setOutputSrc(canvas.toDataURL('image/jpeg', 0.94));
      } catch {
        setOutputSrc(src);
      }
    };
    img.onerror = () => {
      if (!cancelled) setOutputSrc(src);
    };
    img.src = src;

    return () => {
      cancelled = true;
    };
  }, [src, rotation]);

  return outputSrc;
}

const CertificateImageFrame: React.FC<{
  src?: string;
  rotation: number;
  alt: string;
}> = ({ src, rotation, alt }) => {
  const resolvedSrc = useRotatedImageSrc(src, rotation);

  return (
    <div className="qual-cert-frame">
      {resolvedSrc ? (
        <img
          src={resolvedSrc}
          alt={alt}
          className="qual-cert-img"
        />
      ) : null}
    </div>
  );
};

export const QualificationCertificatePrintModal: React.FC<
  QualificationCertificatePrintModalProps
> = ({ isOpen, records, masters, allUsers, offices, divisions, onClose }) => {
  const [submissionDate, setSubmissionDate] = useState<string>(() => getTodayJstYmd());
  const [titleMode, setTitleMode] = useState<TitleMode>('auto');
  const [customTitle, setCustomTitle] = useState<string>('運転免許証確認書');
  const [pages, setPages] = useState<PageItemState[]>([]);

  const objectUrlsRef = useRef<string[]>([]);

  const revokeAllObjectUrls = useCallback(() => {
    for (const url of objectUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    objectUrlsRef.current = [];
  }, []);

  const userMap = useMemo(() => {
    const map = new Map<string, User>();
    allUsers.forEach((u) => map.set(String(u.id), u));
    return map;
  }, [allUsers]);

  const masterMap = useMemo(() => {
    const map = new Map<string, QualificationMaster>();
    masters.forEach((m) => map.set(String(m.id), m));
    return map;
  }, [masters]);

  // モーダルオープン時に対象レコード群の初期状態を作成し、添付画像・PDFを並列読み込み
  useEffect(() => {
    if (!isOpen) {
      revokeAllObjectUrls();
      setPages([]);
      return;
    }

    setSubmissionDate(getTodayJstYmd());

    const initialPages: PageItemState[] = records.map((rec) => {
      const holder = userMap.get(String(rec.userId));
      const master = masterMap.get(String(rec.qualificationId));
      const qualName = rec.qualificationName || master?.name || '資格';
      const offName = holder ? getUserOfficeName(holder, offices) : '';
      const divName = holder ? getUserDivisionName(holder, divisions) : '';
      const affiliation = [offName, divName].filter(Boolean).join('　');

      return {
        recordId: rec.id,
        record: rec,
        qualName,
        isDriverLicense: isDriverLicenseQualification(qualName),
        holderName: holder?.name || rec.userId,
        affiliation,
        candidates: [],
        frontCandidateId: '',
        backCandidateId: '',
        frontRotation: 0,
        backRotation: 0,
        isLoading: (rec.files?.length || 0) > 0,
        error: null,
      };
    });

    setPages(initialPages);

    let cancelled = false;

    const loadRecordFiles = async (rec: UserQualification) => {
      const files = Array.isArray(rec.files) ? rec.files : [];
      if (files.length === 0) return;

      const resolvedCandidates: ResolvedImageCandidate[] = [];
      const errors: string[] = [];

      for (const file of files) {
        if (cancelled) return;
        const isImg = isImageQualificationFile(file);
        const isPdf = isPdfQualificationFile(file);
        if (!isImg && !isPdf) continue;

        try {
          const res = await fetch(
            `${API_BASE_URL}/qualifications/${encodeURIComponent(rec.id)}/files/${encodeURIComponent(file.id)}/download?inline=1`
          );
          if (!res.ok) {
            errors.push(`${file.fileName} の取得に失敗 (${res.status})`);
            continue;
          }
          const blob = await res.blob();
          if (cancelled) return;

          if (isImg) {
            const objUrl = URL.createObjectURL(blob);
            objectUrlsRef.current.push(objUrl);
            resolvedCandidates.push({
              id: file.id,
              fileId: file.id,
              label: file.fileName,
              fileName: file.fileName,
              src: objUrl,
              isObjectUrl: true,
            });
          } else if (isPdf) {
            const pdfCandidates = await renderPdfBlobToImageCandidates(blob, file, 4);
            resolvedCandidates.push(...pdfCandidates);
          }
        } catch (err: any) {
          errors.push(`${file.fileName}: ${err?.message || '読み込みエラー'}`);
        }
      }

      if (cancelled) return;

      const { frontId, backId } = pickInitialFrontBack(resolvedCandidates);

      setPages((prev) =>
        prev.map((p) =>
          p.recordId === rec.id
            ? {
                ...p,
                candidates: resolvedCandidates,
                frontCandidateId: frontId,
                backCandidateId: backId,
                isLoading: false,
                error: errors.length > 0 ? errors.join(' / ') : null,
              }
            : p
        )
      );
    };

    // 同時並列数 3 で安全に読み込み
    const queue = [...records];
    const concurrency = Math.min(3, Math.max(1, queue.length));
    const workers = Array.from({ length: concurrency }, async () => {
      while (queue.length > 0 && !cancelled) {
        const nextRec = queue.shift();
        if (nextRec) {
          await loadRecordFiles(nextRec);
        }
      }
    });
    void Promise.all(workers);

    return () => {
      cancelled = true;
      revokeAllObjectUrls();
    };
  }, [isOpen, records, userMap, masterMap, offices, divisions, revokeAllObjectUrls]);

  // Esc キーで閉じる
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const loadingCount = useMemo(() => pages.filter((p) => p.isLoading).length, [pages]);
  const loadedCount = pages.length - loadingCount;

  const getResolvedSheetMeta = (page: PageItemState): {
    title: string;
    frontHeading: string;
    backHeading: string;
  } => {
    if (titleMode === 'driver_license') {
      return {
        title: '運転免許証確認書',
        frontHeading: '・免許証　表',
        backHeading: '・免許証　裏',
      };
    }
    if (titleMode === 'custom') {
      const t = customTitle.trim() || '資格証確認書';
      const isLic = /免許/.test(t);
      return {
        title: t,
        frontHeading: isLic ? '・免許証　表' : '・資格証　表',
        backHeading: isLic ? '・免許証　裏' : '・資格証　裏',
      };
    }
    // auto
    if (page.isDriverLicense) {
      return {
        title: '運転免許証確認書',
        frontHeading: '・免許証　表',
        backHeading: '・免許証　裏',
      };
    }
    const baseName = page.qualName.endsWith('確認書')
      ? page.qualName
      : `${page.qualName}確認書`;
    return {
      title: baseName,
      frontHeading: '・資格証　表',
      backHeading: '・資格証　裏',
    };
  };

  const updatePage = (recordId: string, patch: Partial<PageItemState>) => {
    setPages((prev) => prev.map((p) => (p.recordId === recordId ? { ...p, ...patch } : p)));
  };

  const handlePrint = () => {
    const prevTitle = document.title;
    const dateCompact = submissionDate.replace(/-/g, '');
    if (pages.length === 1) {
      const meta = getResolvedSheetMeta(pages[0]);
      document.title = `${meta.title}_${pages[0].holderName}_${dateCompact}`;
    } else {
      const label =
        titleMode === 'driver_license'
          ? '運転免許証確認書'
          : titleMode === 'custom'
          ? customTitle.trim() || '資格確認書'
          : pages.every((p) => p.isDriverLicense)
          ? '運転免許証確認書'
          : '資格確認書';
      document.title = `${label}_一括${pages.length}件_${dateCompact}`;
    }

    const restore = () => {
      document.title = prevTitle;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    // ブラウザによっては afterprint が発火しない場合のフォールバック
    setTimeout(restore, 1500);
  };

  if (!isOpen) return null;

  const formattedSubmissionDate = formatSubmissionDateJp(submissionDate);

  return createPortal(
    <div className="fixed inset-0 z-[70] overflow-y-auto bg-slate-900/75 backdrop-blur-xs flex justify-center p-2 sm:p-6 print:p-0 print:bg-white print:static qual-cert-print-portal">
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 0;
          }
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          #root {
            display: none !important;
          }
          .qual-cert-print-portal {
            position: static !important;
            display: block !important;
            background: #ffffff !important;
            padding: 0 !important;
            overflow: visible !important;
            height: auto !important;
          }
          .qual-cert-print-container {
            width: 100% !important;
            max-width: none !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .qual-cert-page-wrapper {
            margin: 0 !important;
            padding: 0 !important;
            break-after: page;
            page-break-after: always;
          }
          .qual-cert-page-wrapper:last-child {
            break-after: auto;
            page-break-after: auto;
          }
          .qual-cert-sheet {
            width: 210mm !important;
            height: 297mm !important;
            min-height: 297mm !important;
            max-height: 297mm !important;
            margin: 0 auto !important;
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            overflow: hidden !important;
          }
        }

        .qual-cert-sheet {
          width: 210mm;
          min-height: 297mm;
          padding: 15mm 18mm 16mm 18mm;
          background: #ffffff;
          color: #000000;
          box-sizing: border-box;
          font-family: "Yu Gothic", "YuGothic", "Hiragino Kaku Gothic ProN", "Meiryo", sans-serif;
          position: relative;
        }

        .qual-cert-info-table {
          width: 82%;
          margin: 0 auto;
          border-collapse: collapse;
          table-layout: fixed;
        }

        .qual-cert-info-table th,
        .qual-cert-info-table td {
          border: 1px solid #000000;
          padding: 8px 10px;
          font-size: 13.5px;
          line-height: 1.4;
          vertical-align: middle;
        }

        .qual-cert-info-table th {
          font-weight: 500;
          text-align: center;
          background: #ffffff;
          white-space: nowrap;
        }

        .qual-cert-info-table td {
          font-weight: 500;
          text-align: left;
          word-break: break-word;
        }

        .qual-cert-section-label {
          width: 88%;
          margin: 0 auto 14px auto;
          font-size: 13.5px;
          font-weight: 500;
          color: #000000;
        }

        .qual-cert-frame {
          width: 96mm;
          height: 60mm;
          margin: 0 auto;
          border: 1px dotted #4b5563;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 2.5mm;
          box-sizing: border-box;
          background: #ffffff;
          overflow: hidden;
        }

        .qual-cert-img {
          max-width: 100%;
          max-height: 100%;
          width: auto;
          height: auto;
          object-fit: contain;
          display: block;
        }
      `}</style>

      <div className="w-full max-w-[216mm] flex flex-col items-center qual-cert-print-container">
        {/* 操作ツールバー（印刷時非表示） */}
        <div className="w-full bg-slate-800 text-white rounded-2xl px-4 py-3.5 mb-5 shadow-xl space-y-3 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5 text-emerald-300" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-extrabold flex items-center gap-2 flex-wrap">
                  <span>確認書 A4縦 PDF / 印刷プレビュー</span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 whitespace-nowrap">
                    全 {pages.length} ページ
                  </span>
                </div>
                <div className="text-[11px] text-slate-300 mt-0.5">
                  印刷ダイアログの送信先で「PDF に保存」を選ぶと、1人1ページの A4 縦 PDF として出力できます
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={pages.length === 0 || loadingCount > 0}
                onClick={handlePrint}
                className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-extrabold rounded-xl flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors whitespace-nowrap"
              >
                {loadingCount > 0 ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Printer className="w-4 h-4" />
                )}
                <span>
                  {loadingCount > 0
                    ? `画像読込中 (${loadedCount}/${pages.length})`
                    : '印刷 / PDF保存を実行'}
                </span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-bold rounded-xl flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
              >
                <X className="w-4 h-4" />
                <span>閉じる</span>
              </button>
            </div>
          </div>

          {/* 共通設定（提出日・タイトル形式） */}
          <div className="flex flex-wrap items-center gap-3 pt-2.5 border-t border-slate-700 text-xs">
            <label className="flex items-center gap-1.5 text-slate-200 font-bold">
              <Calendar className="w-3.5 h-3.5 text-emerald-300" />
              <span>提出日:</span>
              <input
                type="date"
                value={submissionDate}
                onChange={(e) => setSubmissionDate(e.target.value)}
                className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-600 text-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
            </label>

            <div className="flex items-center gap-1.5 text-slate-200 font-bold flex-wrap">
              <span>タイトル:</span>
              <select
                value={titleMode}
                onChange={(e) => setTitleMode(e.target.value as TitleMode)}
                className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-600 text-white text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-400 cursor-pointer"
              >
                <option value="auto">資格名に合わせる（自動）</option>
                <option value="driver_license">すべて「運転免許証確認書」で統一</option>
                <option value="custom">自由入力</option>
              </select>
              {titleMode === 'custom' && (
                <input
                  type="text"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="例: 運転免許証確認書"
                  className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-600 text-white text-xs w-48 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                />
              )}
            </div>
          </div>
        </div>

        {/* 各ページ（画面ではカード＋調整バー、印刷時は純粋な A4 縦シートのみ） */}
        <div className="w-full space-y-6 print:space-y-0">
          {pages.map((page, index) => {
            const meta = getResolvedSheetMeta(page);
            const frontCandidate = page.candidates.find((c) => c.id === page.frontCandidateId);
            const backCandidate = page.candidates.find((c) => c.id === page.backCandidateId);

            return (
              <div
                key={page.recordId}
                className="qual-cert-page-wrapper flex flex-col items-center"
              >
                {/* ページ別微調整コントロール（印刷時非表示） */}
                <div className="w-full max-w-[210mm] bg-white/95 border border-slate-300 rounded-t-xl px-4 py-2.5 flex flex-col gap-2 text-xs text-slate-700 shadow-sm print:hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-extrabold text-slate-900">
                      <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[11px] font-mono">
                        {index + 1} / {pages.length}
                      </span>
                      <span>{page.holderName}</span>
                      <span className="text-slate-400">|</span>
                      <span className="text-emerald-700">{page.qualName}</span>
                      {page.isLoading && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-indigo-600 font-bold">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          写しを読み込み中...
                        </span>
                      )}
                    </div>

                    <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                      <span>所属表記:</span>
                      <input
                        type="text"
                        value={page.affiliation}
                        onChange={(e) =>
                          updatePage(page.recordId, { affiliation: e.target.value })
                        }
                        placeholder="例: 名古屋支店　工務"
                        className="px-2 py-1 rounded-lg border border-slate-300 bg-slate-50 focus:bg-white text-xs text-slate-900 w-44 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </label>
                  </div>

                  {page.error && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{page.error}</span>
                    </div>
                  )}

                  {!page.isLoading && (
                    <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-100">
                      {/* 表選択 */}
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] font-extrabold text-slate-600 whitespace-nowrap">
                          表:
                        </span>
                        <select
                          value={page.frontCandidateId}
                          onChange={(e) =>
                            updatePage(page.recordId, {
                              frontCandidateId: e.target.value,
                              frontRotation: 0,
                            })
                          }
                          className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-800 max-w-[200px] cursor-pointer"
                        >
                          <option value="">（空枠にする）</option>
                          {page.candidates.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        {page.frontCandidateId && (
                          <button
                            type="button"
                            onClick={() =>
                              updatePage(page.recordId, {
                                frontRotation: (page.frontRotation + 90) % 360,
                              })
                            }
                            className="p-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 cursor-pointer"
                            title="表面画像を90度回転"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {/* 表裏入れ替え */}
                      {page.candidates.length >= 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            updatePage(page.recordId, {
                              frontCandidateId: page.backCandidateId,
                              backCandidateId: page.frontCandidateId,
                              frontRotation: page.backRotation,
                              backRotation: page.frontRotation,
                            })
                          }
                          className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:text-indigo-700 text-[11px] font-bold text-slate-600 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          title="表と裏を入れ替え"
                        >
                          <ArrowLeftRight className="w-3 h-3" />
                          <span>表裏入替</span>
                        </button>
                      )}

                      {/* 裏選択 */}
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] font-extrabold text-slate-600 whitespace-nowrap">
                          裏:
                        </span>
                        <select
                          value={page.backCandidateId}
                          onChange={(e) =>
                            updatePage(page.recordId, {
                              backCandidateId: e.target.value,
                              backRotation: 0,
                            })
                          }
                          className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-800 max-w-[200px] cursor-pointer"
                        >
                          <option value="">（空枠にする）</option>
                          {page.candidates.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        {page.backCandidateId && (
                          <button
                            type="button"
                            onClick={() =>
                              updatePage(page.recordId, {
                                backRotation: (page.backRotation + 90) % 360,
                              })
                            }
                            className="p-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 cursor-pointer"
                            title="裏面画像を90度回転"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {page.candidates.length === 0 && (
                        <span className="text-[11px] text-slate-400">
                          ※ 写しファイル未登録（空枠で出力されます）
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* A4縦 確認書シート本体（添付様式準拠） */}
                <div className="w-full overflow-x-auto print:overflow-visible flex justify-center">
                  <div className="qual-cert-sheet shadow-2xl rounded-b-xl print:rounded-none shrink-0">
                  {/* 右上：提出日 */}
                  <div
                    style={{
                      textAlign: 'right',
                      fontSize: '13.5px',
                      marginBottom: '26px',
                      paddingRight: '4mm',
                    }}
                  >
                    提出日：{formattedSubmissionDate}
                  </div>

                  {/* 中央：下線付きタイトル */}
                  <div style={{ textAlign: 'center', marginBottom: '34px' }}>
                    <h1
                      style={{
                        display: 'inline-block',
                        fontSize: '21px',
                        fontWeight: 700,
                        letterSpacing: '0.06em',
                        borderBottom: '1.5px solid #000000',
                        padding: '0 22px 2px 22px',
                        margin: 0,
                        lineHeight: 1.35,
                      }}
                    >
                      {meta.title}
                    </h1>
                  </div>

                  {/* 所属・氏名テーブル */}
                  <div style={{ marginBottom: '28px' }}>
                    <table className="qual-cert-info-table">
                      <colgroup>
                        <col style={{ width: '13%' }} />
                        <col style={{ width: '37%' }} />
                        <col style={{ width: '13%' }} />
                        <col style={{ width: '37%' }} />
                      </colgroup>
                      <tbody>
                        <tr style={{ height: '42px' }}>
                          <th>所　属</th>
                          <td>{page.affiliation}</td>
                          <th>氏　名</th>
                          <td>{page.holderName}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* 表面セクション */}
                  <div style={{ marginBottom: '34px' }}>
                    <div className="qual-cert-section-label">{meta.frontHeading}</div>
                    <div style={{ paddingTop: '10px' }}>
                      <CertificateImageFrame
                        src={frontCandidate?.src}
                        rotation={page.frontRotation}
                        alt={`${page.holderName} ${meta.frontHeading}`}
                      />
                    </div>
                  </div>

                  {/* 裏面セクション */}
                  <div>
                    <div className="qual-cert-section-label">{meta.backHeading}</div>
                    <div style={{ paddingTop: '10px' }}>
                      <CertificateImageFrame
                        src={backCandidate?.src}
                        rotation={page.backRotation}
                        alt={`${page.holderName} ${meta.backHeading}`}
                      />
                    </div>
                  </div>
                </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
};

import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  Maximize2,
  RefreshCw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  FileFetchProgress,
  fetchFileBlobWithCache,
  getCachedPreviewEntry,
} from '../../utils/filePreviewCache';
import { PreviewLoadingState } from './PreviewLoadingState';

export interface PdfViewerProps {
  /** PDFの取得元URL（http/https/相対URL または blob:URL） */
  url?: string;
  /** すでに取得済みのBlobを直接渡す場合（再フェッチを省略） */
  blob?: Blob | null;
  fileName: string;
  /** filePreviewCache 用の明示キャッシュキー */
  cacheKey?: string;
  onDownload?: () => void;
  /** コンテナ用の追加クラス名 */
  className?: string;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3.0;
const ZOOM_STEP = 0.25;

function detectTouchOrTabletDevice(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(pointer: coarse)').matches) return true;
  } catch {
    // ignore
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const maxTouch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
  return /Android|iPad|iPhone|iPod|Silk|Tablet/i.test(ua) || maxTouch > 1;
}

function getCanvasLimits() {
  const isTouch = detectTouchOrTabletDevice();
  return {
    isTouch,
    maxCanvasSide: isTouch ? 2880 : 4096,
    maxCanvasPixels: isTouch ? 5_000_000 : 12_000_000,
    maxDpr: isTouch ? 1.5 : 2,
    releaseFarPagesThreshold: isTouch ? 6 : 16,
  };
}

let pdfWorkerConfigured = false;

function resolvePdfWorkerUrl(): string {
  if (!pdfWorkerUrl) return '';
  if (typeof window !== 'undefined') {
    try {
      return new URL(pdfWorkerUrl, window.location.href).href;
    } catch {
      return pdfWorkerUrl;
    }
  }
  return pdfWorkerUrl;
}

function ensurePdfWorkerConfigured(): void {
  if (pdfWorkerConfigured) return;
  const resolved = resolvePdfWorkerUrl();
  if (typeof window !== 'undefined' && resolved) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = resolved;
  }
  pdfWorkerConfigured = true;
}

function resolveCMapUrl(): string {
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
      // fall through
    }
  }
  const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  return `${normalizedBase}pdfjs/cmaps/`;
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  totalPages: number;
  containerWidth: number;
  zoom: number;
  rotation: number;
  defaultAspectRatio: number;
  scrollRoot: HTMLDivElement | null;
  registerPageElement: (pageNum: number, el: HTMLDivElement | null) => void;
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    totalPages,
    containerWidth,
    zoom,
    rotation,
    defaultAspectRatio,
    scrollRoot,
    registerPageElement,
  }) => {
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const renderTaskRef = useRef<RenderTask | null>(null);

    const [isNearViewport, setIsNearViewport] = useState<boolean>(pageNumber <= 2);
    const [pageRendered, setPageRendered] = useState<boolean>(false);
    const [pageError, setPageError] = useState<string | null>(null);
    const [pageRetrySeq, setPageRetrySeq] = useState<number>(0);
    const [pageSize, setPageSize] = useState<{ width: number; height: number } | null>(null);

    const setRef = useCallback(
      (el: HTMLDivElement | null) => {
        wrapperRef.current = el;
        registerPageElement(pageNumber, el);
      },
      [pageNumber, registerPageElement]
    );

    // 表示領域の前後のみ描画する遅延レンダリング（多数ページPDFでもタブレット/モバイルで落ちないように制御）
    useEffect(() => {
      const el = wrapperRef.current;
      if (!el) return;

      if (typeof IntersectionObserver === 'undefined') {
        setIsNearViewport(true);
        return;
      }

      const { releaseFarPagesThreshold } = getCanvasLimits();
      const observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          if (entry.isIntersecting) {
            setIsNearViewport(true);
          } else if (totalPages > releaseFarPagesThreshold) {
            setIsNearViewport(false);
          }
        },
        {
          root: scrollRoot,
          rootMargin: '550px 0px',
          threshold: 0.01,
        }
      );

      observer.observe(el);
      return () => observer.disconnect();
    }, [scrollRoot, totalPages]);

    // Canvas 描画処理（タブレット等のGPUメモリ上限に備え、失敗時は低負荷1x解像度で自動再試行）
    useEffect(() => {
      let cancelled = false;
      const { maxCanvasSide, maxCanvasPixels, maxDpr, releaseFarPagesThreshold } = getCanvasLimits();

      const cancelActiveRender = () => {
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
          } catch {
            // ignore cancel error
          }
          renderTaskRef.current = null;
        }
      };

      if (!isNearViewport) {
        cancelActiveRender();
        if (totalPages > releaseFarPagesThreshold && canvasRef.current) {
          canvasRef.current.width = 0;
          canvasRef.current.height = 0;
          setPageRendered(false);
        }
        return;
      }

      if (containerWidth <= 0) return;

      setPageError(null);

      const renderAtScale = async (
        page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>,
        viewport: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['getViewport']>,
        cssWidth: number,
        cssHeight: number,
        lowMemoryMode: boolean
      ) => {
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        let outputScale = lowMemoryMode ? 1 : Math.min(window.devicePixelRatio || 1, maxDpr);
        const sideLimit = lowMemoryMode ? 1920 : maxCanvasSide;
        const pixelLimit = lowMemoryMode ? 2_400_000 : maxCanvasPixels;

        const scaledW = viewport.width * outputScale;
        const scaledH = viewport.height * outputScale;
        if (scaledW > sideLimit || scaledH > sideLimit) {
          outputScale *= Math.min(sideLimit / scaledW, sideLimit / scaledH);
        }
        const totalPixels = viewport.width * outputScale * viewport.height * outputScale;
        if (totalPixels > pixelLimit) {
          outputScale *= Math.sqrt(pixelLimit / totalPixels);
        }
        outputScale = Math.max(0.5, outputScale);

        const targetPixelW = Math.max(1, Math.floor(viewport.width * outputScale));
        const targetPixelH = Math.max(1, Math.floor(viewport.height * outputScale));

        cancelActiveRender();

        canvas.width = targetPixelW;
        canvas.height = targetPixelH;
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) {
          throw new Error('2D描画コンテキストを確保できませんでした。');
        }

        const transform =
          outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;

        const task = page.render({
          canvas,
          viewport,
          transform,
        });
        renderTaskRef.current = task;

        await task.promise;
        if (!cancelled) {
          renderTaskRef.current = null;
          setPageRendered(true);
          setPageError(null);
        }
      };

      const renderPage = async () => {
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;

          const baseViewport = page.getViewport({ scale: 1, rotation });
          const fitScale = containerWidth / Math.max(1, baseViewport.width);
          const effectiveScale = Math.max(0.1, fitScale * zoom);
          const viewport = page.getViewport({ scale: effectiveScale, rotation });

          const cssWidth = Math.max(1, Math.floor(viewport.width));
          const cssHeight = Math.max(1, Math.floor(viewport.height));
          setPageSize({ width: cssWidth, height: cssHeight });

          try {
            await renderAtScale(page, viewport, cssWidth, cssHeight, false);
          } catch (firstErr: any) {
            if (firstErr?.name === 'RenderingCancelledException' || cancelled) {
              return;
            }
            console.warn(
              `[PdfViewer] Page ${pageNumber} render failed at high DPI, retrying in low-memory mode:`,
              firstErr
            );
            await renderAtScale(page, viewport, cssWidth, cssHeight, true);
          }
        } catch (err: any) {
          if (err?.name === 'RenderingCancelledException' || cancelled) {
            return;
          }
          console.warn(`[PdfViewer] Page ${pageNumber} render error:`, err);
          if (!cancelled) {
            setPageError(err?.message ? String(err.message) : 'ページの描画に失敗しました。');
          }
        }
      };

      renderPage();

      return () => {
        cancelled = true;
        cancelActiveRender();
      };
    }, [pdfDoc, pageNumber, containerWidth, zoom, rotation, isNearViewport, totalPages, pageRetrySeq]);

    const fallbackWidth = Math.max(200, Math.floor(containerWidth * zoom));
    const fallbackHeight = Math.max(
      260,
      Math.floor(fallbackWidth * (rotation % 180 === 0 ? defaultAspectRatio : 1 / defaultAspectRatio))
    );
    const displayWidth = pageSize?.width ?? fallbackWidth;
    const displayHeight = pageSize?.height ?? fallbackHeight;

    return (
      <div
        ref={setRef}
        data-pdf-page={pageNumber}
        className="relative bg-white shadow-md rounded-sm border border-slate-200/90 overflow-hidden shrink-0"
        style={{
          width: `${displayWidth}px`,
          height: `${displayHeight}px`,
        }}
      >
        <canvas ref={canvasRef} className="block bg-white" />
        {pageError ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/95 text-slate-600 p-4 text-center gap-2">
            <AlertCircle className="w-5 h-5 text-rose-500" />
            <span className="text-xs font-bold text-slate-700">
              {pageNumber} ページ目の描画に失敗しました
            </span>
            <span className="text-[11px] text-slate-500 max-w-xs break-all">{pageError}</span>
            <button
              type="button"
              onClick={() => {
                setPageRendered(false);
                setPageError(null);
                setPageRetrySeq((n) => n + 1);
              }}
              className="mt-1 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>このページを再描画</span>
            </button>
          </div>
        ) : (
          !pageRendered && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/90 text-slate-400 gap-1.5 pointer-events-none">
              <Loader2 className="w-5 h-5 animate-spin text-rose-500" />
              <span className="text-[11px] font-semibold tabular-nums">
                {pageNumber} / {totalPages} ページを描画中...
              </span>
            </div>
          )
        )}
      </div>
    );
  }
);

PdfPageCanvas.displayName = 'PdfPageCanvas';

export function PdfViewer({
  url = '',
  blob = null,
  fileName,
  cacheKey,
  onDownload,
  className = '',
}: PdfViewerProps) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageInput, setPageInput] = useState<string>('1');
  const [defaultAspectRatio, setDefaultAspectRatio] = useState<number>(1.414); // A4縦比率の初期値
  const [loading, setLoading] = useState<boolean>(true);
  const [progress, setProgress] = useState<FileFetchProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState<number>(0);

  const [zoom, setZoom] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);
  const [containerWidth, setContainerWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return 680;
    const pad = window.innerWidth < 640 ? 24 : 56;
    return Math.max(240, Math.min(920, Math.floor(window.innerWidth - pad)));
  });
  const [scrollRootEl, setScrollRootEl] = useState<HTMLDivElement | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());

  const setScrollContainerNode = useCallback((el: HTMLDivElement | null) => {
    scrollContainerRef.current = el;
    setScrollRootEl(el);
  }, []);

  const registerPageElement = useCallback((pageNum: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElementsRef.current.set(pageNum, el);
    } else {
      pageElementsRef.current.delete(pageNum);
    }
  }, []);

  // 表示コンテナの幅を監視して、PC・スマホ両方で幅フィット自動計算
  useEffect(() => {
    const el = scrollRootEl;
    if (!el) return;

    const updateWidth = () => {
      const horizontalPadding = window.innerWidth < 640 ? 16 : 40;
      const available = Math.max(240, Math.floor(el.clientWidth - horizontalPadding));
      setContainerWidth((prev) => (Math.abs(prev - available) >= 4 ? available : prev));
    };

    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => updateWidth());
      ro.observe(el);
      return () => ro.disconnect();
    }

    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [scrollRootEl]);

  // PDFデータの取得と pdfjs-dist によるドキュメント展開
  useEffect(() => {
    let isMounted = true;
    let activeLoadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;

    ensurePdfWorkerConfigured();

    setErrorMessage(null);
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);
    setPageInput('1');
    setZoom(1);
    setRotation(0);

    const openFromBlob = async (sourceBlob: Blob) => {
      const arrayBuffer = await sourceBlob.arrayBuffer();
      if (!isMounted) return;

      const bytes = new Uint8Array(arrayBuffer);
      if (bytes.byteLength === 0) {
        throw new Error('PDFファイルが空（0バイト）のため表示できません。');
      }

      const loadingTask = pdfjsLib.getDocument({
        data: bytes,
        cMapUrl: resolveCMapUrl(),
        cMapPacked: true,
        useSystemFonts: true,
      });
      activeLoadingTask = loadingTask;

      const doc = await loadingTask.promise;
      if (!isMounted) {
        loadingTask.destroy().catch(() => {});
        return;
      }

      // 1ページ目の縦横比を取得してプレースホルダー高さを正確に計算
      try {
        const firstPage = await doc.getPage(1);
        if (isMounted) {
          const vp = firstPage.getViewport({ scale: 1 });
          if (vp.width > 0 && vp.height > 0) {
            setDefaultAspectRatio(vp.height / vp.width);
          }
        }
      } catch {
        // 比率取得失敗時はA4比率のまま続行
      }

      if (!isMounted) return;
      setPdfDoc(doc);
      setNumPages(doc.numPages);
      setCurrentPage(1);
      setPageInput('1');
      setLoading(false);
    };

    const loadPdf = async () => {
      try {
        // 1. Blob 直接指定時（資格管理など）
        if (blob) {
          setLoading(true);
          setProgress({
            loaded: blob.size,
            total: blob.size,
            percent: 100,
            fromCache: true,
          });
          await openFromBlob(blob);
          return;
        }

        if (!url) {
          throw new Error('PDFファイルのURLが指定されていません。');
        }

        // 2. キャッシュヒット時は通信なしで即時展開
        const cached = reloadSeq === 0 ? getCachedPreviewEntry(url, cacheKey) : null;
        if (cached) {
          setLoading(true);
          setProgress({
            loaded: cached.size,
            total: cached.size,
            percent: 100,
            fromCache: true,
          });
          await openFromBlob(cached.blob);
          return;
        }

        // 3. 未キャッシュ時はAPIからストリーム取得＆キャッシュ保存
        setLoading(true);
        setProgress({ loaded: 0, total: null, percent: null, fromCache: false });

        const result = await fetchFileBlobWithCache(url, {
          cacheKey,
          forceRefresh: reloadSeq > 0,
          expectedMimeType: 'application/pdf',
          rejectHtmlError: true,
          onProgress: (p) => {
            if (isMounted) {
              setProgress(p);
            }
          },
        });
        if (!isMounted) return;

        await openFromBlob(result.blob);
      } catch (err: any) {
        if (!isMounted) return;
        console.error('[PdfViewer] PDF読み込み・描画エラー:', err);
        const rawMsg = err?.message ? String(err.message) : '';
        if (err?.name === 'PasswordException') {
          setErrorMessage('パスワードで保護されたPDFのため、プレビュー表示できません。ダウンロードしてご確認ください。');
        } else if (err?.name === 'InvalidPDFException') {
          setErrorMessage('PDFデータの形式を読み取れませんでした（ファイル破損、またはサーバーからPDF以外が返却された可能性があります）。');
        } else {
          setErrorMessage(rawMsg || 'PDFの読み込みに失敗しました。通信環境をご確認のうえ再試行してください。');
        }
        setLoading(false);
      }
    };

    loadPdf();

    return () => {
      isMounted = false;
      if (activeLoadingTask) {
        activeLoadingTask.destroy().catch(() => {});
        activeLoadingTask = null;
      }
    };
  }, [url, blob, cacheKey, reloadSeq]);

  // スクロール位置に連動して現在のページ番号を自動更新
  const handleScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || numPages <= 1) return;

    const containerRect = container.getBoundingClientRect();
    const centerY = containerRect.top + containerRect.height * 0.35;

    let closestPage = currentPage;
    let closestDistance = Number.POSITIVE_INFINITY;

    pageElementsRef.current.forEach((el, pageNum) => {
      const rect = el.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      const dist = Math.abs(midY - centerY);
      if (dist < closestDistance) {
        closestDistance = dist;
        closestPage = pageNum;
      }
    });

    if (closestPage !== currentPage) {
      setCurrentPage(closestPage);
      setPageInput(String(closestPage));
    }
  }, [currentPage, numPages]);

  const scrollToPage = useCallback(
    (targetPage: number) => {
      if (numPages <= 0) return;
      const clamped = Math.max(1, Math.min(numPages, targetPage));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      const el = pageElementsRef.current.get(clamped);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [numPages]
  );

  const handlePageInputSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) {
      scrollToPage(parsed);
    } else {
      setPageInput(String(currentPage));
    }
  };

  const handleZoomOut = () => {
    setZoom((prev) => Math.max(MIN_ZOOM, Math.round((prev - ZOOM_STEP) * 100) / 100));
  };

  const handleZoomIn = () => {
    setZoom((prev) => Math.min(MAX_ZOOM, Math.round((prev + ZOOM_STEP) * 100) / 100));
  };

  const handleResetFit = () => {
    setZoom(1);
  };

  const handleRotate = () => {
    setRotation((prev) => (prev + 90) % 360);
  };

  const canOpenExternal = Boolean(url && !url.startsWith('blob:') && !url.startsWith('data:'));

  return (
    <div
      className={`flex-1 w-full h-full min-h-0 relative bg-slate-200/80 overflow-hidden flex flex-col ${className}`}
    >
      {/* PDF 操作ツールバー（読み込み完了時） */}
      {!loading && !errorMessage && pdfDoc && (
        <div className="px-2.5 sm:px-4 py-2 bg-slate-800 text-slate-100 border-b border-slate-700 flex flex-wrap items-center justify-between gap-2 shrink-0 select-none">
          {/* ページ移動 */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => scrollToPage(currentPage - 1)}
              disabled={currentPage <= 1}
              className="p-1.5 rounded-lg bg-slate-700/80 hover:bg-slate-600 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              title="前のページ"
              aria-label="前のページ"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <form onSubmit={handlePageInputSubmit} className="flex items-center gap-1 text-xs font-semibold">
              <input
                type="text"
                inputMode="numeric"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
                onBlur={() => {
                  const parsed = parseInt(pageInput, 10);
                  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= numPages) {
                    if (parsed !== currentPage) scrollToPage(parsed);
                  } else {
                    setPageInput(String(currentPage));
                  }
                }}
                aria-label="ページ番号"
                className="w-10 px-1.5 py-0.5 text-center bg-slate-900 text-white border border-slate-600 rounded-md text-xs font-bold tabular-nums focus:outline-none focus:border-rose-400"
              />
              <span className="text-slate-300 tabular-nums whitespace-nowrap">/ {numPages}</span>
            </form>

            <button
              type="button"
              onClick={() => scrollToPage(currentPage + 1)}
              disabled={currentPage >= numPages}
              className="p-1.5 rounded-lg bg-slate-700/80 hover:bg-slate-600 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              title="次のページ"
              aria-label="次のページ"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* 拡大・縮小・幅フィット・回転 */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={zoom <= MIN_ZOOM}
              className="p-1.5 rounded-lg bg-slate-700/80 hover:bg-slate-600 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              title="縮小"
              aria-label="縮小"
            >
              <ZoomOut className="w-4 h-4" />
            </button>

            <span className="min-w-[46px] text-center text-xs font-bold tabular-nums text-slate-100 whitespace-nowrap">
              {Math.round(zoom * 100)}%
            </span>

            <button
              type="button"
              onClick={handleZoomIn}
              disabled={zoom >= MAX_ZOOM}
              className="p-1.5 rounded-lg bg-slate-700/80 hover:bg-slate-600 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              title="拡大"
              aria-label="拡大"
            >
              <ZoomIn className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleResetFit}
              className={`px-2 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                zoom === 1
                  ? 'bg-rose-600 text-white'
                  : 'bg-slate-700/80 hover:bg-slate-600 text-slate-200'
              }`}
              title="画面幅に合わせる"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">幅に合わせる</span>
            </button>

            <button
              type="button"
              onClick={handleRotate}
              className="p-1.5 rounded-lg bg-slate-700/80 hover:bg-slate-600 transition-colors cursor-pointer"
              title="90度回転"
              aria-label="90度回転"
            >
              <RotateCw className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* メインコンテンツ領域 */}
      {loading ? (
        <PreviewLoadingState
          title="PDFを読み込み中..."
          subtitle="初回のみファイルを取得します（次回以降はキャッシュから即時表示）"
          progress={progress}
          accentClass="text-rose-600"
          barClass="bg-rose-600"
        />
      ) : errorMessage ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-slate-100">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mb-3 border border-rose-200">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h4 className="text-sm font-bold text-slate-800 mb-1.5">PDFプレビューを表示できませんでした</h4>
          <p className="text-xs text-slate-600 max-w-md leading-relaxed mb-5">{errorMessage}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setReloadSeq((n) => n + 1)}
              className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>再読み込み</span>
            </button>
            {onDownload && (
              <button
                type="button"
                onClick={onDownload}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ダウンロード</span>
              </button>
            )}
            {canOpenExternal && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 bg-slate-700 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>別タブで開く</span>
              </a>
            )}
          </div>
        </div>
      ) : (
        <div
          ref={setScrollContainerNode}
          onScroll={handleScroll}
          aria-label={fileName}
          className="flex-1 w-full overflow-auto p-2 sm:p-5 bg-slate-200/80"
        >
          <div className="flex flex-col items-center gap-3 sm:gap-4 min-w-max mx-auto">
            {pdfDoc &&
              Array.from({ length: numPages }, (_, idx) => {
                const pageNum = idx + 1;
                return (
                  <PdfPageCanvas
                    key={`${pageNum}`}
                    pdfDoc={pdfDoc}
                    pageNumber={pageNum}
                    totalPages={numPages}
                    containerWidth={containerWidth}
                    zoom={zoom}
                    rotation={rotation}
                    defaultAspectRatio={defaultAspectRatio}
                    scrollRoot={scrollRootEl}
                    registerPageElement={registerPageElement}
                  />
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}

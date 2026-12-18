import React, { useRef, useState, useEffect, useCallback } from 'react';
import { Eraser, Check, X, AlertCircle } from 'lucide-react';

interface SignaturePadProps {
  initialSignature?: string;
  onSave: (signatureBase64: string) => void;
  onCancel: () => void;
  title?: string;
}

export const SignaturePad: React.FC<SignaturePadProps> = ({
  initialSignature,
  onSave,
  onCancel,
  title = 'お客様サイン（電子署名）',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const hasDrawnRef = useRef(!!initialSignature);
  const lastSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const [hasDrawn, setHasDrawn] = useState(!!initialSignature);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const configureContext = useCallback((ctx: CanvasRenderingContext2D, dpr: number) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = '#0f172a'; // 濃いスレート（黒）
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, []);

  const syncCanvasSize = useCallback(
    (preserveSnapshot: boolean) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dpr = window.devicePixelRatio || 1;
      const targetWidth = Math.round(rect.width * dpr);
      const targetHeight = Math.round(rect.height * dpr);

      if (canvas.width === targetWidth && canvas.height === targetHeight) {
        return;
      }

      // タブレット縦⇔横回転時に既存の署名内容を失わないようスナップショットを退避
      let snapshotDataUrl: string | null = null;
      if (preserveSnapshot && hasDrawnRef.current && canvas.width > 0 && canvas.height > 0) {
        try {
          snapshotDataUrl = canvas.toDataURL('image/png');
        } catch {
          snapshotDataUrl = null;
        }
      }

      canvas.width = targetWidth;
      canvas.height = targetHeight;
      lastSizeRef.current = { width: rect.width, height: rect.height };

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      configureContext(ctx, dpr);

      const sourceImage = snapshotDataUrl || (!preserveSnapshot ? initialSignature : undefined);
      if (sourceImage) {
        const img = new Image();
        img.onload = () => {
          const currentCanvas = canvasRef.current;
          if (!currentCanvas) return;
          const currentCtx = currentCanvas.getContext('2d');
          if (!currentCtx) return;
          const currentRect = currentCanvas.getBoundingClientRect();
          const currentDpr = window.devicePixelRatio || 1;
          configureContext(currentCtx, currentDpr);
          currentCtx.drawImage(img, 0, 0, currentRect.width, currentRect.height);
        };
        img.src = sourceImage;
      }
    },
    [configureContext, initialSignature]
  );

  useEffect(() => {
    hasDrawnRef.current = !!initialSignature;
    setHasDrawn(!!initialSignature);
    syncCanvasSize(false);

    const container = containerRef.current;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && container) {
      observer = new ResizeObserver(() => {
        syncCanvasSize(true);
      });
      observer.observe(container);
    }

    const handleViewportChange = () => {
      syncCanvasSize(true);
    };
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);

    return () => {
      if (observer) observer.disconnect();
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('orientationchange', handleViewportChange);
    };
  }, [initialSignature, syncCanvasSize]);

  const getCoordinates = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // 右クリック等は無視（タッチ・ペン・左クリックのみ対応）
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    // 回転直後などでサイズ未同期の場合に備えて描画前に整合確認
    const rect = canvas.getBoundingClientRect();
    if (
      Math.abs(rect.width - lastSizeRef.current.width) > 1 ||
      Math.abs(rect.height - lastSizeRef.current.height) > 1
    ) {
      syncCanvasSize(true);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // setPointerCapture 非対応環境は無視
    }

    const { x, y } = getCoordinates(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    // 点打ち（タップのみ）でも描画されるよう微小ストロークを残す
    ctx.lineTo(x + 0.1, y + 0.1);
    ctx.stroke();

    isDrawingRef.current = true;
    hasDrawnRef.current = true;
    setHasDrawn(true);
    setErrorMessage(null);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { x, y } = getCoordinates(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const canvas = canvasRef.current;
    if (canvas) {
      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    configureContext(ctx, dpr);
    hasDrawnRef.current = false;
    setHasDrawn(false);
    setErrorMessage(null);
  };

  const handleConfirm = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!hasDrawn) {
      setErrorMessage('枠内にサイン（手書き署名）をご記入ください。');
      return;
    }
    const dataUrl = canvas.toDataURL('image/png');
    onSave(dataUrl);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full max-h-[92dvh] overflow-y-auto flex flex-col">
        {/* ヘッダー */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 rounded-full bg-emerald-400"></div>
            <h3 className="font-bold text-base tracking-wide">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-slate-300 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* ガイド文 */}
        <div className="px-5 pt-3 pb-2 text-xs text-slate-500 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <span>枠内にお客様のフルネーム（手書き署名）をご記入ください。</span>
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 text-slate-600 hover:text-rose-600 text-xs font-semibold px-2.5 py-1.5 rounded bg-white border border-slate-200 shadow-2xs hover:bg-rose-50 shrink-0 cursor-pointer"
          >
            <Eraser className="w-3.5 h-3.5" />
            書き直す
          </button>
        </div>

        {/* バリデーションメッセージ（PWAでも自然なインライン表示） */}
        {errorMessage && (
          <div className="mx-4 mt-3 px-3 py-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* キャンバスエリア */}
        <div className="p-4 flex flex-col items-center bg-slate-100/50">
          <div
            ref={containerRef}
            className="w-full h-56 bg-white rounded-xl border-2 border-dashed border-slate-300 relative overflow-hidden shadow-inner touch-none select-none cursor-crosshair"
          >
            <canvas
              ref={canvasRef}
              className="w-full h-full block touch-none"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
            {!hasDrawn && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none text-slate-300 font-medium text-sm px-4 text-center">
                ここに指またはペンでサインをご記入ください
              </div>
            )}
          </div>
        </div>

        {/* アクションボタン */}
        <div className="px-5 py-3.5 bg-white border-t border-slate-200 flex items-center justify-end gap-2.5 shrink-0 safe-bottom">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="px-5 py-2 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            サインを確定して受領
          </button>
        </div>
      </div>
    </div>
  );
};

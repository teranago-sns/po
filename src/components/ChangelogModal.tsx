import React, { useEffect } from 'react';
import { History, X, Clock } from 'lucide-react';
import { APP_CHANGELOG } from '../config/changelog';
import { APP_VERSION } from '../config/version';

interface ChangelogModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ChangelogModal({ isOpen, onClose }: ChangelogModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="changelog-modal-title"
    >
      <div
        className="w-full max-w-xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
              <History className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="changelog-modal-title" className="text-sm font-bold text-slate-900 truncate">
                TERAPO 改定履歴
              </h2>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                現在バージョン: {APP_VERSION.display}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer shrink-0"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 divide-y divide-slate-100">
          {APP_CHANGELOG.map((entry, idx) => (
            <section
              key={`${entry.version}-${idx}`}
              className={idx === 0 ? 'pb-4' : 'py-4 first:pt-0 last:pb-1'}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 font-mono tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{entry.dateTime}</span>
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-mono font-semibold tabular-nums whitespace-nowrap">
                  {entry.version}
                </span>
              </div>
              <ul className="space-y-1.5 pl-4 list-disc marker:text-indigo-400 text-xs sm:text-[13px] text-slate-700 leading-relaxed">
                {entry.items.map((item, itemIdx) => (
                  <li key={itemIdx} className="break-words">
                    {item}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}

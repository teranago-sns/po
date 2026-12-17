import React from 'react';
import { AlertCircle, Download, ExternalLink, RefreshCw } from 'lucide-react';

interface PreviewErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
  fileName?: string;
  url?: string;
  onDownload?: () => void;
}

interface PreviewErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class PreviewErrorBoundary extends React.Component<
  PreviewErrorBoundaryProps,
  PreviewErrorBoundaryState
> {
  constructor(props: PreviewErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): PreviewErrorBoundaryState {
    const msg =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
        ? error
        : 'プレビューモジュールの読み込み中にエラーが発生しました。';
    return { hasError: true, errorMessage: msg };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('[PreviewErrorBoundary] Preview render/load error:', error, info);
  }

  componentDidUpdate(prevProps: PreviewErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      const { url, onDownload, fileName } = this.props;
      const canOpenExternal = Boolean(
        url && !url.startsWith('blob:') && !url.startsWith('data:')
      );

      return (
        <div className="flex-1 w-full h-full min-h-[280px] flex flex-col items-center justify-center p-6 text-center bg-slate-100">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mb-3 border border-rose-200">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h4 className="text-sm font-bold text-slate-800 mb-1.5">
            プレビューを起動できませんでした
          </h4>
          <p className="text-xs text-slate-600 max-w-md leading-relaxed mb-2">
            {fileName ? `「${fileName}」の` : ''}
            プレビュー表示中にエラーが発生しました。ブラウザの再読み込みまたはダウンロードをお試しください。
          </p>
          {this.state.errorMessage && (
            <p className="text-[11px] font-mono text-slate-500 bg-white border border-slate-200 rounded-lg px-3 py-1.5 max-w-md break-all mb-4">
              {this.state.errorMessage}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>再試行</span>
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
            {canOpenExternal && url && (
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
      );
    }

    return this.props.children;
  }
}

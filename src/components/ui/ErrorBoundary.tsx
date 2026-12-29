import {AlertTriangle, RotateCw} from 'lucide-react';
import {Component, type ErrorInfo, type ReactNode} from 'react';
import {reportError} from '@/src/lib/observability/reportError';

interface ErrorBoundaryProps {
  children: ReactNode;
  sectionName?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage?: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {hasError: false, errorMessage: undefined};

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportError(error, `ErrorBoundary:${this.props.sectionName ?? 'Panel'}`, {
      componentStack: info.componentStack?.slice(0, 400) ?? '',
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <div className="text-sm font-semibold text-slate-900">
            Something went wrong loading this section.
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Your workspace data is safe. Reload this panel to continue working.
          </p>
          {this.state.errorMessage && (
            <p className="mx-auto max-w-lg rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[11px] text-slate-600 break-words">
              {this.state.errorMessage}
            </p>
          )}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => this.setState({hasError: false})}
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span>Reload Panel</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

import {AlertTriangle, X} from 'lucide-react';
import {useState} from 'react';
import type {PersistentFailure} from '@/src/lib/alerts/persistentFailures';

export function PersistentFailureBanner({
  failures,
  onDismiss,
  onRetry,
  className = '',
}: {
  failures: PersistentFailure[];
  onDismiss: (key: string) => void;
  onRetry?: (key: string) => void;
  className?: string;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  if (failures.length === 0) return null;

  return (
    <div className={`space-y-2 ${className}`} role="alert" aria-live="assertive">
      {failures.map((failure) => (
        <div
          key={failure.key}
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-900 shadow-[0_2px_10px_-6px_rgba(15,23,42,0.15)]"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <div className="min-w-0">
                <div className="font-semibold">{failure.title}</div>
                <div className="mt-0.5 leading-relaxed text-red-800">{failure.summary}</div>
                {failure.details && (
                  <button
                    type="button"
                    onClick={() => setOpenKey((prev) => (prev === failure.key ? null : failure.key))}
                    aria-expanded={openKey === failure.key}
                    className="mt-1 inline-flex min-h-[44px] items-center text-[11px] font-semibold text-red-800 underline underline-offset-2 lg:min-h-[30px]"
                  >
                    {openKey === failure.key ? 'Hide details' : 'Details'}
                  </button>
                )}
                {failure.details && openKey === failure.key && (
                  <pre className="mt-1 max-h-32 max-w-2xl overflow-auto whitespace-pre-wrap break-words rounded-lg border border-red-200 bg-white/70 px-2.5 py-2 text-[11px] leading-snug text-red-900">
                    {failure.details}
                  </pre>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {onRetry && (
                <button
                  type="button"
                  onClick={() => onRetry(failure.key)}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-red-700 px-3 text-[11px] font-semibold text-white hover:bg-red-800 lg:min-h-[34px]"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={() => onDismiss(failure.key)}
                aria-label={`Dismiss ${failure.title}`}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-red-700 hover:bg-red-100 lg:min-h-[34px] lg:min-w-[34px]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

import {Loader2, Upload, X} from 'lucide-react';
import {useEffect, useRef, useState, type ChangeEvent, type DragEvent} from 'react';
import {useFocusTrap} from '@/src/hooks/useFocusTrap';
import type {TcgplayerOrderCsvParseResult} from '@/src/lib/marketplaces/tcgplayerCsvSync';

interface ImportShippingCsvModalProps {
  open: boolean;
  csvText: string;
  onChangeCsvText: (text: string) => void;
  parsePreview: TcgplayerOrderCsvParseResult | null;
  importing: boolean;
  onCommitImport: () => Promise<boolean>;
  onClose: () => void;
}

export function ImportShippingCsvModal({
  open,
  csvText,
  onChangeCsvText,
  parsePreview,
  importing,
  onCommitImport,
  onClose,
}: ImportShippingCsvModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const requestClose = () => {
    if (!importing) onClose();
  };
  useFocusTrap(dialogRef, open, requestClose);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const handleFile = async (file: File) => {
    const text = await file.text();
    onChangeCsvText(text);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await handleFile(file);
    }
  };

  const handleFileInput = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await handleFile(file);
    }
    e.target.value = '';
  };

  const handleImportClick = async () => {
    const ok = await onCommitImport();
    if (ok) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4 overscroll-contain-strict"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-shipping-csv-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          requestClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-xl rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2
              id="import-shipping-csv-title"
              className="text-base font-semibold text-slate-900"
            >
              Import TCGplayer Shipping CSV
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Upload TCGplayer&apos;s Export Shipping CSV to import orders, deduct inventory, and flag high-value shipments.
            </p>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={requestClose}
            aria-label="Close Import Shipping CSV modal"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px] sm:min-w-[36px]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => void handleDrop(e)}
            className={`rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
              dragActive
                ? 'border-emerald-500 bg-emerald-50/50'
                : 'border-slate-200 bg-slate-50/60'
            }`}
          >
            <Upload className="mx-auto h-6 w-6 text-slate-400" />
            <p className="mt-2 text-xs font-medium text-slate-700">
              Drag and drop a TCGplayer Export Shipping CSV here, or{' '}
              <label className="cursor-pointer font-semibold text-emerald-700 underline hover:text-emerald-800">
                choose a file
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => void handleFileInput(e)}
                  className="sr-only"
                />
              </label>
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Re-uploading the same CSV safely skips already-imported Order Numbers.
            </p>
          </div>

          {parsePreview && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="font-semibold text-slate-900">
                  Preview: {parsePreview.totalOrders} total order(s)
                </span>
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-semibold text-emerald-800">
                  {parsePreview.newOrders} new
                </span>
                <span className="rounded-full bg-slate-200 px-2.5 py-0.5 font-semibold text-slate-700">
                  {parsePreview.duplicateOrders} already imported (skipped)
                </span>
                {parsePreview.unmatchedItems.length > 0 && (
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-800">
                    {parsePreview.unmatchedItems.length} Needs SKU Match
                  </span>
                )}
              </div>
              {parsePreview.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {parsePreview.warnings.join(' ')}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 bg-white px-6 py-4">
          <button
            type="button"
            disabled={importing}
            onClick={() => {
              onChangeCsvText('');
              onClose();
            }}
            className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[40px]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!parsePreview || importing}
            aria-busy={importing || undefined}
            onClick={() => void handleImportClick()}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[40px]"
          >
            {importing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {importing
              ? 'Importing...'
              : parsePreview
                ? `Import ${parsePreview.newOrders} Order(s)`
                : 'Import CSV'}
          </button>
        </div>
      </div>
    </div>
  );
}

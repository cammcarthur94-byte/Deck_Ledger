import {
  AlertTriangle,
  Check,
  Download,
  Printer,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useFocusTrap} from '@/src/hooks/useFocusTrap';
import {useToast} from '@/src/components/ui/ToastProvider';
import type {PickListRow, PickListSortMode} from '@/src/lib/orders/pickList';
import {
  buildPrintablePullSheetHtml,
  formatFinishLabel,
  getPullSheetFormatConfig,
  injectPrintPageStyle,
  PULL_SHEET_FORMATS,
  readSavedPullSheetFormat,
  savePullSheetFormat,
  sortPickListRowsForPrint,
  type PullSheetPaperFormat,
} from '@/src/lib/orders/pullSheetPrint';
import {getLanguageShortBadge, normalizeLanguage} from '@/src/lib/scanning/language';

interface PullSheetPrintModalProps {
  open: boolean;
  onClose: () => void;
  rows: PickListRow[];
  storeName: string;
  sortMode: PickListSortMode;
  onChangeSortMode: (mode: PickListSortMode) => void;
}

function PullSheetPrintDocument({
  rows,
  format,
  sortMode,
  storeName,
  printedAtLabel,
}: {
  rows: PickListRow[];
  format: PullSheetPaperFormat;
  sortMode: PickListSortMode;
  storeName: string;
  printedAtLabel: string;
}) {
  const sortedRows = useMemo(
    () => sortPickListRowsForPrint(rows, sortMode),
    [rows, sortMode],
  );
  const totalCards = useMemo(
    () => sortedRows.reduce((sum, r) => sum + r.quantity, 0),
    [sortedRows],
  );
  const totalOrders = useMemo(
    () => new Set(sortedRows.map((r) => r.orderId)).size,
    [sortedRows],
  );
  const cfg = getPullSheetFormatConfig(format);

  return (
    <div className="bg-white text-black font-sans">
      <div className="border-b-2 border-black pb-2 mb-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-black">
            {storeName} — Pull Sheet
          </h2>
          <span className="text-[11px] font-semibold tabular-nums text-black">
            {cfg.label} ({cfg.subtitle})
          </span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-black">
          <span>Printed: {printedAtLabel}</span>
          <span>Orders: {totalOrders}</span>
          <span>Total Cards to Pull: {totalCards}</span>
          <span>Sorted: {sortMode === 'by_location' ? 'Shelf Slot' : 'Order #'}</span>
        </div>
      </div>

      {(format === 'letter' || format === 'a4' || format === 'half_letter') && (
        <table className="w-full max-w-full border-collapse text-left text-[11px] text-black">
          <thead>
            <tr className="border-b-2 border-slate-900 font-bold">
              <th className="py-2 px-1 w-9 text-center">Pick</th>
              <th className="py-2 px-1.5">Location / Slot</th>
              <th className="py-2 px-1.5">Card Name</th>
              <th className="py-2 px-1.5">Lang</th>
              <th className="py-2 px-1.5">Finish</th>
              <th className="py-2 px-1.5">Cond</th>
              <th className="py-2 px-1.5 text-right">Qty</th>
              <th className="py-2 px-1.5 text-right whitespace-nowrap">Order #</th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((row) => {
              const lang = normalizeLanguage(row.language);
              const isNonEn = lang !== 'EN';
              const gameSku = [row.category, row.sku].filter(Boolean).join(' · ') || '—';
              return (
                <tr
                  key={row.rowId}
                  className="border-b border-slate-300 break-inside-avoid"
                >
                  <td className="py-2 px-1 text-center align-top w-9">
                    <span className="inline-block h-3.5 w-3.5 rounded-[2px] border-[1.5px] border-black bg-white" />
                  </td>
                  <td className="py-2 px-1.5 align-top font-bold tabular-nums whitespace-nowrap">
                    <div>{row.locationSlot}</div>
                    <div className="text-[9px] font-normal text-slate-600">{row.locationName}</div>
                  </td>
                  <td className="py-2 px-1.5 align-top">
                    <div className="font-bold text-black leading-snug">{row.title}</div>
                    <div className="text-[10px] tabular-nums text-slate-600 leading-snug">
                      {gameSku}
                    </div>
                  </td>
                  <td className="py-2 px-1.5 align-top whitespace-nowrap">
                    {isNonEn ? (
                      <span className="inline-block rounded border-[1.5px] border-black bg-white px-1.5 py-0.5 text-[10px] font-extrabold text-black">
                        {getLanguageShortBadge(row.language)}
                      </span>
                    ) : (
                      <span className="text-[10px] font-semibold text-slate-500">EN</span>
                    )}
                  </td>
                  <td className="py-2 px-1.5 align-top whitespace-nowrap">
                    <span className="inline-block rounded border border-slate-500 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-black">
                      {formatFinishLabel(row.finish)}
                    </span>
                  </td>
                  <td className="py-2 px-1.5 align-top font-bold whitespace-nowrap">
                    {row.condition}
                  </td>
                  <td className="py-2 px-1.5 align-top text-right font-bold tabular-nums">
                    {row.quantity}
                  </td>
                  <td className="py-2 px-1.5 align-top text-right font-semibold tabular-nums whitespace-nowrap">
                    #{row.externalOrderId}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {format === 'thermal_4x6' && (
        <div className="space-y-2">
          {sortedRows.map((row) => {
            const lang = normalizeLanguage(row.language);
            const isNonEn = lang !== 'EN';
            return (
              <div
                key={row.rowId}
                className="rounded-md border-[1.5px] border-black p-2.5 break-inside-avoid"
              >
                <div className="flex items-center justify-between border-b border-dashed border-slate-500 pb-1 mb-1.5">
                  <span className="text-sm font-extrabold tabular-nums">
                    SLOT: {row.locationSlot}
                  </span>
                  <span className="text-sm font-extrabold tabular-nums">
                    QTY: {row.quantity}
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 inline-block h-4 w-4 shrink-0 rounded-[2px] border-[1.5px] border-black bg-white" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-black">{row.title}</div>
                    <div className="mt-0.5 text-[10px] text-slate-700 tabular-nums">
                      {[row.category, row.setName, `#${row.externalOrderId}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      {isNonEn && (
                        <span className="inline-block rounded border-[1.5px] border-black bg-white px-1.5 py-0.5 text-[10px] font-extrabold text-black">
                          {getLanguageShortBadge(row.language)}
                        </span>
                      )}
                      <span className="inline-block rounded border border-black bg-white px-1.5 py-0.5 text-[10px] font-semibold text-black">
                        {formatFinishLabel(row.finish)}
                      </span>
                      <span className="inline-block rounded border-[1.5px] border-black bg-white px-1.5 py-0.5 text-[10px] font-bold text-black">
                        {row.condition}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {format === 'receipt_80mm' && (
        <div className="divide-y divide-dashed divide-black">
          {sortedRows.map((row) => {
            const lang = normalizeLanguage(row.language);
            const isNonEn = lang !== 'EN';
            return (
              <div key={row.rowId} className="py-1.5 text-[11px] break-inside-avoid">
                <div className="font-bold tabular-nums">
                  [ ] {row.quantity}× {row.title}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px]">
                  {isNonEn && (
                    <span className="inline-block rounded border-[1.5px] border-black px-1 font-extrabold">
                      {getLanguageShortBadge(row.language)}
                    </span>
                  )}
                  <span>
                    [{formatFinishLabel(row.finish)} · {row.condition}]
                  </span>
                </div>
                <div className="mt-0.5 flex items-center justify-between text-[10px] font-bold tabular-nums">
                  <span>Slot: {row.locationSlot}</span>
                  <span>#{row.externalOrderId}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PullSheetPrintModal({
  open,
  onClose,
  rows,
  storeName,
  sortMode,
  onChangeSortMode,
}: PullSheetPrintModalProps) {
  const {showToast} = useToast();
  const [format, setFormat] = useState<PullSheetPaperFormat>(() => readSavedPullSheetFormat());
  const [printFallbackMsg, setPrintFallbackMsg] = useState<string | null>(null);
  const printBtnRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, open, onClose);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  const printedAtLabel = useMemo(
    () =>
      new Date().toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
    [open],
  );

  // Sync @page size CSS dynamically whenever format changes
  useEffect(() => {
    injectPrintPageStyle(format);
    savePullSheetFormat(format);
  }, [format, open]);

  // Mark body so @media print hides #root and reveals #deckledger-pull-sheet-print cleanly
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (rows.length > 0) {
      document.body.classList.add('deckledger-has-pull-sheet');
    } else {
      document.body.classList.remove('deckledger-has-pull-sheet');
    }
    return () => {
      document.body.classList.remove('deckledger-has-pull-sheet');
    };
  }, [rows.length]);

  // Initial focus inside modal
  useEffect(() => {
    if (!open) return;
    setPrintFallbackMsg(null);
    const timer = window.setTimeout(() => {
      printBtnRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [open]);

  const handlePrintNow = () => {
    setPrintFallbackMsg(null);
    injectPrintPageStyle(format);
    try {
      if (typeof window.print !== 'function') {
        setPrintFallbackMsg(
          'Your browser blocked direct printing. Use "Download Printable HTML" below to open and print the pull sheet.',
        );
        return;
      }
      window.print();
    } catch {
      setPrintFallbackMsg(
        'Print dialog could not be opened in this browser. Use "Download Printable HTML" below instead.',
      );
    }
  };

  const handleDownloadHtml = () => {
    const html = buildPrintablePullSheetHtml({
      rows,
      format,
      sortMode,
      storeName,
      printedAtLabel,
    });
    const blob = new Blob([html], {type: 'text/html;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `deckledger-pull-sheet-${format}-${new Date().toISOString().slice(0, 10)}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Downloaded printable pull sheet HTML.', 'success');
  };

  const selectedCfg = getPullSheetFormatConfig(format);

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-[1px] print:hidden sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pull-sheet-print-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div
            ref={dialogRef}
            className="flex max-h-[calc(100dvh-2rem)] w-full max-w-5xl xl:max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:max-h-[calc(100dvh-3rem)]"
          >
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2
                  id="pull-sheet-print-title"
                  className="text-base font-bold text-slate-900"
                >
                  Print Pull Sheet
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Choose your printer paper size and verify the live layout before printing.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close print preview"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body: Spacious Two-Column Layout */}
            <div className="flex flex-1 min-h-0 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
              {/* Left Column (~320px): Compact Controls */}
              <div className="w-full lg:w-[320px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/60 p-4 space-y-4 lg:overflow-y-auto">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
                    Paper Size &amp; Format
                  </div>
                  <div className="space-y-1.5" role="radiogroup" aria-label="Paper size">
                    {PULL_SHEET_FORMATS.map((cfg) => {
                      const active = format === cfg.id;
                      return (
                        <button
                          key={cfg.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setFormat(cfg.id)}
                          className={`w-full min-h-[44px] rounded-xl border px-3 py-2 text-left motion-safe:transition-all motion-safe:duration-150 flex items-center gap-2.5 ${
                            active
                              ? 'border-emerald-600 bg-emerald-50/80 shadow-xs'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <span
                            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                              active
                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {active && <Check className="h-2.5 w-2.5" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-slate-900 leading-tight">
                              {cfg.label}{' '}
                              <span className="font-semibold text-slate-500">
                                · {cfg.subtitle}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-500 leading-snug">
                              {cfg.description}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                    Pick Order Sorting
                  </div>
                  <div className="inline-flex w-full rounded-full border border-slate-200 bg-white p-1">
                    <button
                      type="button"
                      onClick={() => onChangeSortMode('by_location')}
                      className={`flex-1 min-h-[38px] rounded-full px-3 py-1 text-xs font-semibold motion-safe:transition-colors ${
                        sortMode === 'by_location'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Shelf Slot
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeSortMode('by_order')}
                      className={`flex-1 min-h-[38px] rounded-full px-3 py-1 text-xs font-semibold motion-safe:transition-colors ${
                        sortMode === 'by_order'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Order #
                    </button>
                  </div>
                </div>

                {printFallbackMsg && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                    <span>{printFallbackMsg}</span>
                  </div>
                )}
              </div>

              {/* Right Column (flex-1): Live Paper Preview */}
              <div className="flex-1 min-w-0 bg-slate-100 p-4 sm:p-6 overflow-visible lg:overflow-y-auto flex flex-col items-center">
                <div
                  className={`mb-2.5 flex w-full ${selectedCfg.previewAspectClass} items-center justify-between text-xs text-slate-500`}
                >
                  <span>
                    Live Preview · <strong className="text-slate-800">{selectedCfg.label}</strong> ({selectedCfg.subtitle})
                  </span>
                  <span className="tabular-nums">
                    {rows.length} {rows.length === 1 ? 'line' : 'lines'}
                  </span>
                </div>
                <div
                  className={`w-full ${selectedCfg.previewAspectClass} rounded-xl border border-slate-300 bg-white p-5 shadow-md`}
                >
                  <PullSheetPrintDocument
                    rows={rows}
                    format={format}
                    sortMode={sortMode}
                    storeName={storeName}
                    printedAtLabel={printedAtLabel}
                  />
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={handleDownloadHtml}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5 text-slate-600" />
                <span>Download Printable HTML</span>
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  ref={printBtnRef}
                  type="button"
                  disabled={rows.length === 0}
                  onClick={handlePrintNow}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print Now</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Body-Level Print Portal (unclipped by #root flex/overflow) */}
      {typeof document !== 'undefined' &&
        rows.length > 0 &&
        createPortal(
          <div id="deckledger-pull-sheet-print" className="hidden print:block">
            <PullSheetPrintDocument
              rows={rows}
              format={format}
              sortMode={sortMode}
              storeName={storeName}
              printedAtLabel={printedAtLabel}
            />
          </div>,
          document.body,
        )}
    </>
  );
}

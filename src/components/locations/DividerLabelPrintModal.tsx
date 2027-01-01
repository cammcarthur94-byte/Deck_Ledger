import {Printer, QrCode, Barcode, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import {buildQrCodeMatrix} from '@/src/lib/catalog/qrSvg';
import {formatChaosCode, normalizeBoxLabel} from '@/src/lib/locations/chaosAllocator';

export type DividerLabelLayout = 'sheet' | 'thermal';

export interface DividerLabelPrintPreset {
  prefix: string;
  boxLabel: string;
  startBin: number;
  count: number;
  binPadding: number;
  streamName?: string;
  singleCodeOverride?: string | null;
}

interface DividerLabelPrintModalProps {
  open: boolean;
  preset: DividerLabelPrintPreset | null;
  onClose: () => void;
}

/**
 * Minimal Code-39 barcode encoder (supports 0-9, A-Z, -, space, ., $, /, +, %).
 * Returns an array of bar/space widths (1 = narrow, 3 = wide) starting with a bar.
 */
const CODE39_TABLE: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  '*': 'nwnnwnwnn',
};

function encodeCode39Bars(text: string): Array<{x: number; w: number}> {
  const sanitized = `*${text
    .toUpperCase()
    .replace(/[^A-Z0-9\-. ]/g, '-')}*`;
  const bars: Array<{x: number; w: number}> = [];
  let cursor = 0;
  for (let i = 0; i < sanitized.length; i += 1) {
    const pattern = CODE39_TABLE[sanitized[i]] ?? CODE39_TABLE['-'];
    for (let j = 0; j < pattern.length; j += 1) {
      const width = pattern[j] === 'w' ? 3 : 1;
      const isBar = j % 2 === 0;
      if (isBar) {
        bars.push({x: cursor, w: width});
      }
      cursor += width;
    }
    // Inter-character narrow space
    cursor += 1;
  }
  return bars;
}

function getCode39TotalWidth(text: string): number {
  const sanitized = `*${text
    .toUpperCase()
    .replace(/[^A-Z0-9\-. ]/g, '-')}*`;
  let total = 0;
  for (let i = 0; i < sanitized.length; i += 1) {
    const pattern = CODE39_TABLE[sanitized[i]] ?? CODE39_TABLE['-'];
    for (let j = 0; j < pattern.length; j += 1) {
      total += pattern[j] === 'w' ? 3 : 1;
    }
    total += 1;
  }
  return Math.max(1, total - 1);
}

function LabelQrSvg({code, size = 44}: {code: string; size?: number}) {
  const matrix = useMemo(() => buildQrCodeMatrix(code), [code]);
  const n = matrix.length;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${n} ${n}`}
      shapeRendering="crispEdges"
      aria-label={`QR code for ${code}`}
      className="shrink-0 bg-white"
    >
      <rect x={0} y={0} width={n} height={n} fill="#ffffff" />
      {matrix.map((row, r) =>
        row.map((cell, c) =>
          cell ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#0f172a" /> : null,
        ),
      )}
    </svg>
  );
}

function LabelBarcodeSvg({code}: {code: string}) {
  const bars = useMemo(() => encodeCode39Bars(code), [code]);
  const totalWidth = useMemo(() => getCode39TotalWidth(code), [code]);
  return (
    <svg
      viewBox={`0 0 ${totalWidth} 20`}
      preserveAspectRatio="none"
      className="h-5 w-full max-w-[160px]"
      aria-label={`Barcode for ${code}`}
    >
      {bars.map((bar, idx) => (
        <rect key={idx} x={bar.x} y={0} width={bar.w} height={20} fill="#0f172a" />
      ))}
    </svg>
  );
}

function injectDividerPrintStyle(layout: DividerLabelLayout) {
  if (typeof document === 'undefined') return;
  const styleId = 'deckledger-divider-print-style';
  let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = styleId;
    document.head.appendChild(styleEl);
  }
  const pageRule =
    layout === 'thermal'
      ? '@page { size: 2.25in 1.25in; margin: 0.08in; }'
      : '@page { size: letter portrait; margin: 0.4in; }';

  styleEl.textContent = `
    ${pageRule}
    @media print {
      body.deckledger-has-divider-labels > *:not(#deckledger-divider-labels-print) {
        display: none !important;
      }
      body.deckledger-has-divider-labels #deckledger-divider-labels-print {
        display: block !important;
      }
    }
  `;
}

export function DividerLabelPrintModal({
  open,
  preset,
  onClose,
}: DividerLabelPrintModalProps) {
  const [prefix, setPrefix] = useState('PKMN');
  const [boxLabel, setBoxLabel] = useState('1');
  const [startBin, setStartBin] = useState(1);
  const [count, setCount] = useState(20);
  const [binPadding, setBinPadding] = useState(4);
  const [streamName, setStreamName] = useState('');
  const [singleCodeOverride, setSingleCodeOverride] = useState<string | null>(null);
  const [layout, setLayout] = useState<DividerLabelLayout>('sheet');
  const [includeQr, setIncludeQr] = useState(true);
  const [includeBarcode, setIncludeBarcode] = useState(false);

  useEffect(() => {
    if (!open || !preset) return;
    setPrefix(preset.prefix || 'PKMN');
    setBoxLabel(preset.boxLabel || '1');
    setStartBin(Math.max(1, preset.startBin || 1));
    setCount(Math.max(1, Math.min(200, preset.count || 20)));
    setBinPadding(Math.max(1, Math.min(8, preset.binPadding || 4)));
    setStreamName(preset.streamName || '');
    setSingleCodeOverride(preset.singleCodeOverride ?? null);
  }, [open, preset]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (open) {
      injectDividerPrintStyle(layout);
      document.body.classList.add('deckledger-has-divider-labels');
    } else {
      document.body.classList.remove('deckledger-has-divider-labels');
    }
    return () => {
      document.body.classList.remove('deckledger-has-divider-labels');
    };
  }, [open, layout]);

  const labels = useMemo(() => {
    if (singleCodeOverride) {
      return [
        {
          code: singleCodeOverride,
          subtitle: streamName || 'Storage Box',
        },
      ];
    }
    const cleanPrefix = (prefix || 'BOX').trim().toUpperCase();
    const cleanBox = normalizeBoxLabel(boxLabel);
    const safeStart = Math.max(1, Math.floor(startBin || 1));
    const safeCount = Math.max(1, Math.min(200, Math.floor(count || 1)));
    const safePad = Math.max(1, Math.min(8, Math.floor(binPadding || 4)));

    return Array.from({length: safeCount}, (_, idx) => {
      const binNum = safeStart + idx;
      const code = formatChaosCode(cleanPrefix, cleanBox, binNum, safePad);
      return {
        code,
        subtitle: streamName
          ? `${streamName} · Box ${cleanBox}`
          : `${cleanPrefix} · Box ${cleanBox}`,
      };
    });
  }, [singleCodeOverride, prefix, boxLabel, startBin, count, binPadding, streamName]);

  if (!open) return null;

  const handlePrint = () => {
    injectDividerPrintStyle(layout);
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const firstCode = labels[0]?.code ?? '';
  const lastCode = labels[labels.length - 1]?.code ?? '';

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] sm:p-6 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="divider-label-print-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[100dvh] w-full sm:max-w-4xl flex-col rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden overscroll-contain-strict">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="divider-label-print-title"
                className="text-base font-bold text-slate-900"
              >
                Print Divider Labels
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Generate a printable sheet or thermal roll batch for{' '}
                <span className="font-mono-tabular font-semibold text-slate-700">
                  {firstCode}
                  {labels.length > 1 ? ` through ${lastCode}` : ''}
                </span>{' '}
                ({labels.length} {labels.length === 1 ? 'label' : 'labels'}).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close divider label printer"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors md:h-9 md:w-9"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Controls */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-4 space-y-3">
          {!singleCodeOverride && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Prefix
                </span>
                <input
                  type="text"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value.toUpperCase())}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono-tabular text-xs font-semibold text-slate-900"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Box #
                </span>
                <input
                  type="text"
                  value={boxLabel}
                  onChange={(e) => setBoxLabel(e.target.value.toUpperCase())}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono-tabular text-xs font-semibold text-slate-900"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Start Bin
                </span>
                <input
                  type="number"
                  min={1}
                  value={startBin}
                  onChange={(e) => setStartBin(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono-tabular text-xs font-semibold text-slate-900"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Label Count
                </span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={count}
                  onChange={(e) =>
                    setCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono-tabular text-xs font-semibold text-slate-900"
                />
              </label>
              <label className="block">
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Digits
                </span>
                <select
                  value={binPadding}
                  onChange={(e) => setBinPadding(Number(e.target.value) || 4)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                >
                  <option value={3}>3 digits (001)</option>
                  <option value={4}>4 digits (0001)</option>
                  <option value={5}>5 digits (00001)</option>
                </select>
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setLayout('sheet')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    layout === 'sheet'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sheet (3×10 Grid)
                </button>
                <button
                  type="button"
                  onClick={() => setLayout('thermal')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    layout === 'thermal'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Thermal Roll (2.25×1.25&quot;)
                </button>
              </div>

              {!singleCodeOverride && (
                <div className="inline-flex items-center gap-1">
                  {[1, 10, 20, 50].map((presetQty) => (
                    <button
                      key={presetQty}
                      type="button"
                      onClick={() => setCount(presetQty)}
                      className={`rounded-lg border px-2 py-1 text-xs font-semibold transition-colors ${
                        count === presetQty
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {presetQty}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeQr}
                  onChange={(e) => setIncludeQr(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <QrCode className="h-3.5 w-3.5 text-slate-500" />
                <span>QR Code</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeBarcode}
                  onChange={(e) => setIncludeBarcode(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <Barcode className="h-3.5 w-3.5 text-slate-500" />
                <span>Barcode</span>
              </label>
            </div>
          </div>
        </div>

        {/* Live Preview */}
        <div className="flex-1 overflow-y-auto p-6 bg-slate-100/70">
          <div
            className={
              layout === 'sheet'
                ? 'grid grid-cols-1 sm:grid-cols-3 gap-2.5'
                : 'mx-auto max-w-[260px] space-y-2.5'
            }
          >
            {labels.map((lbl) => (
              <div
                key={lbl.code}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 shadow-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="truncate text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {lbl.subtitle}
                  </div>
                  <div className="font-mono-tabular text-sm font-bold text-slate-900 tracking-tight">
                    {lbl.code}
                  </div>
                  {includeBarcode && (
                    <div className="pt-0.5">
                      <LabelBarcodeSvg code={lbl.code} />
                    </div>
                  )}
                </div>
                {includeQr && <LabelQrSvg code={lbl.code} size={44} />}
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse gap-3 border-t border-slate-200 bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span className="text-xs leading-relaxed text-slate-500">
            Tip: Enable &ldquo;Background graphics&rdquo; in your browser print dialog for crisp divider borders.
          </span>
          <div className="flex shrink-0 items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors sm:min-h-[36px]"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors sm:min-h-[36px]"
            >
              <Printer className="h-4 w-4" />
              <span>Print {labels.length} {labels.length === 1 ? 'Label' : 'Labels'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  const printPortal = (
    <div id="deckledger-divider-labels-print" className="hidden print:block">
      <div
        className={
          layout === 'sheet'
            ? 'grid grid-cols-3 gap-2'
            : 'space-y-1'
        }
      >
        {labels.map((lbl) => (
          <div
            key={`print-${lbl.code}`}
            style={layout === 'thermal' ? {pageBreakAfter: 'always'} : undefined}
            className="flex items-center justify-between gap-2 rounded border border-slate-400 bg-white px-2.5 py-2 break-inside-avoid"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="truncate text-[9px] font-semibold uppercase tracking-wide text-slate-600">
                {lbl.subtitle}
              </div>
              <div className="font-mono text-sm font-bold text-slate-950">
                {lbl.code}
              </div>
              {includeBarcode && <LabelBarcodeSvg code={lbl.code} />}
            </div>
            {includeQr && <LabelQrSvg code={lbl.code} size={42} />}
          </div>
        ))}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? (
    <>
      {createPortal(modalContent, document.body)}
      {createPortal(printPortal, document.body)}
    </>
  ) : (
    modalContent
  );
}

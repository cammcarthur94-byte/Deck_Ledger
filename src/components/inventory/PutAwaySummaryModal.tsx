import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Layers,
  MapPin,
  PackageCheck,
  Printer,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Button} from '@/src/components/ui/Button';
import {Checkbox} from '@/src/components/ui/BooleanControls';
import {
  buildPutAwaySummary,
  type PutAwayItemInput,
  type PutAwayLocationGroup,
} from '@/src/lib/locations/putAwaySummary';

const LEGACY_DIALOG_STACK: string[] = [];
let LEGACY_DIALOG_OVERFLOW: string | null = null;
let LEGACY_DIALOG_SEQ = 0;

function useLegacyDialog(
  open: boolean,
  dialogRef: {current: HTMLElement | null},
  onClose: () => void,
  canClose = true,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const canCloseRef = useRef(canClose);
  canCloseRef.current = canClose;
  const idRef = useRef('');
  if (!idRef.current) idRef.current = `legacy-dialog-${++LEGACY_DIALOG_SEQ}`;

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const previousFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const id = idRef.current;
    if (typeof document !== 'undefined') {
      if (LEGACY_DIALOG_STACK.length === 0) {
        LEGACY_DIALOG_OVERFLOW = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
      }
      LEGACY_DIALOG_STACK.push(id);
    }
    const getFocusable = () => {
      if (!dialog) return [] as HTMLElement[];
      return Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true');
    };
    const timer = window.setTimeout(() => {
      if (!dialog) return;
      const focusables = getFocusable();
      (focusables[0] ?? dialog).focus({preventScroll: true});
    }, 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (LEGACY_DIALOG_STACK[LEGACY_DIALOG_STACK.length - 1] !== id) return;
      if (event.key === 'Escape') {
        if (!canCloseRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusables = getFocusable();
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus({preventScroll: true});
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus({preventScroll: true});
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus({preventScroll: true});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      const index = LEGACY_DIALOG_STACK.lastIndexOf(id);
      if (index >= 0) LEGACY_DIALOG_STACK.splice(index, 1);
      if (LEGACY_DIALOG_STACK.length === 0 && typeof document !== 'undefined') {
        document.body.style.overflow = LEGACY_DIALOG_OVERFLOW ?? '';
        LEGACY_DIALOG_OVERFLOW = null;
      }
      previousFocus?.focus({preventScroll: true});
    };
  }, [open, dialogRef]);
}

export interface PutAwaySummaryModalProps {
  open: boolean;
  items: PutAwayItemInput[];
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onViewInInventory?: (params: {
    itemIds: string[];
    locationIds: string[];
    locationCodes: string[];
  }) => void;
}

export function PutAwaySummaryModal({
  open,
  items,
  title,
  subtitle,
  onClose,
  onViewInInventory,
}: PutAwaySummaryModalProps) {
  const summary = useMemo(() => buildPutAwaySummary(items), [items]);

  const [filedBins, setFiledBins] = useState<Record<string, boolean>>({});
  const [expandedBins, setExpandedBins] = useState<Record<string, boolean>>({});
  const dialogRef = useRef<HTMLDivElement>(null);
  useLegacyDialog(open, dialogRef, onClose);

  // Reset per-open state when modal opens or items change
  useEffect(() => {
    if (!open) return;
    setFiledBins({});
    setExpandedBins({});
  }, [open, items]);

  // Mark body for clean @media print
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (open && summary.groups.length > 0) {
      document.body.classList.add('deckledger-has-put-away-slip');
    } else {
      document.body.classList.remove('deckledger-has-put-away-slip');
    }
    return () => {
      document.body.classList.remove('deckledger-has-put-away-slip');
    };
  }, [open, summary.groups.length]);

  if (!open) {
    return null;
  }

  const totalBins = summary.groups.length;
  const filedCount = summary.groups.filter((g) => filedBins[g.locationCode]).length;
  const progressPct = totalBins > 0 ? Math.round((filedCount / totalBins) * 100) : 0;

  const allExpanded =
    totalBins > 0 && summary.groups.every((g) => Boolean(expandedBins[g.locationCode]));

  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedBins({});
    } else {
      const next: Record<string, boolean> = {};
      for (const g of summary.groups) {
        next[g.locationCode] = true;
      }
      setExpandedBins(next);
    }
  };

  const toggleBinExpanded = (locationCode: string) => {
    setExpandedBins((prev) => ({
      ...prev,
      [locationCode]: !prev[locationCode],
    }));
  };

  const toggleBinFiled = (locationCode: string) => {
    setFiledBins((prev) => ({
      ...prev,
      [locationCode]: !prev[locationCode],
    }));
  };

  const handlePillClick = (locationCode: string) => {
    setExpandedBins((prev) => ({...prev, [locationCode]: true}));
    if (typeof document !== 'undefined') {
      const el = document.getElementById(`put-away-bin-${locationCode}`);
      el?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    }
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const handleViewBatchInInventory = () => {
    if (!onViewInInventory) return;
    const itemIds = items
      .map((i) => i.inventoryItemId)
      .filter((id): id is string => Boolean(id));
    const locationIds = Array.from(
      new Set(
        summary.groups
          .map((g) => g.locationId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const locationCodes = summary.groups
      .filter((g) => !g.isUnassigned)
      .map((g) => g.locationCode);
    onViewInInventory({itemIds, locationIds, locationCodes});
    onClose();
  };

  const headlineText =
    title ??
    `${summary.totalCards.toLocaleString()} ${summary.totalCards === 1 ? 'card' : 'cards'} added across ${summary.locationCount} ${summary.locationCount === 1 ? 'location' : 'locations'}`;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4 overscroll-contain-strict print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="put-away-summary-title"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full sm:max-w-3xl rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl flex flex-col max-h-[100dvh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header & Rollup Strip */}
        <div className="border-b border-slate-200 px-5 sm:px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-4 bg-white">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700">
                <PackageCheck className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2
                  id="put-away-summary-title"
                  className="text-base sm:text-lg font-bold text-slate-900 leading-snug"
                >
                  {headlineText}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {subtitle ??
                    'Locations sorted in natural walk order. Check off each bin as you file your physical stack.'}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close put-away summary"
              icon={<X className="h-5 w-5" />}
              className="shrink-0"
            />
          </div>

          {/* Horizontal Summary Pills */}
          {summary.groups.length > 0 && (
            <div className="mt-3.5 flex items-center gap-1.5 overflow-x-auto pb-1">
              {summary.groups.map((group) => {
                const isFiled = Boolean(filedBins[group.locationCode]);
                return (
                  <button
                    key={group.locationCode}
                    type="button"
                    onClick={() => handlePillClick(group.locationCode)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors tabular-nums shrink-0 ${
                      isFiled
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                        : group.isUnassigned
                          ? 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                          : 'border-emerald-200/80 bg-white text-slate-800 hover:border-emerald-300 hover:bg-emerald-50/40'
                    }`}
                  >
                    {isFiled && <Check className="h-3 w-3 text-emerald-600" />}
                    <span className="font-mono">{group.locationCode}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-emerald-700">
                      {group.totalQty} {group.totalQty === 1 ? 'card' : 'cards'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Live Progress Bar + Expand/Collapse All */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex-1 min-w-[200px]">
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-semibold text-slate-700 tabular-nums">
                  Filed {filedCount} / {totalBins} {totalBins === 1 ? 'bin' : 'bins'}
                </span>
                {filedCount === totalBins && totalBins > 0 && (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    All bins filed
                  </span>
                )}
              </div>
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                  style={{width: `${progressPct}%`}}
                />
              </div>
            </div>

            {totalBins > 0 && (
              <Button
                type="button"
                variant="secondary"
                size="compact"
                onClick={toggleExpandAll}
                icon={<Layers className="h-3.5 w-3.5 text-slate-500" />}
                className="shrink-0"
              >
                <span>{allExpanded ? 'Collapse All' : 'Expand All'}</span>
              </Button>
            )}
          </div>
        </div>

        {/* Location Group Cards */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-4 space-y-3 bg-slate-50/60">
          {summary.groups.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No committed cards to display.
            </div>
          ) : (
            summary.groups.map((group) => (
              <PutAwayBinCard
                key={group.locationCode}
                group={group}
                isFiled={Boolean(filedBins[group.locationCode])}
                isExpanded={Boolean(expandedBins[group.locationCode])}
                onToggleFiled={() => toggleBinFiled(group.locationCode)}
                onToggleExpand={() => toggleBinExpanded(group.locationCode)}
              />
            ))
          )}
        </div>

        {/* Footer Actions */}
        <div className="shrink-0 border-t border-slate-200 bg-white px-5 sm:px-6 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] flex flex-wrap items-center justify-between gap-2.5">
          <Button
            type="button"
            variant="secondary"
            onClick={handlePrint}
            icon={<Printer className="h-3.5 w-3.5 text-slate-500" />}
          >
            <span>Print Put-Away Slip</span>
          </Button>

          <div className="flex items-center gap-2 ml-auto">
            {onViewInInventory && (
              <Button type="button" variant="soft" onClick={handleViewBatchInInventory}>
                <span>View Batch in Inventory</span>
              </Button>
            )}
            <Button type="button" variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      </div>
    </div>
  );

  const printContent = (
    <div id="deckledger-put-away-slip-print" className="hidden print:block p-6 bg-white text-slate-900">
      <div className="border-b-2 border-slate-900 pb-3 mb-4 flex items-baseline justify-between">
        <div>
          <h1 className="text-lg font-bold">DeckLedger Put-Away Slip</h1>
          <p className="text-xs text-slate-600 mt-0.5">{headlineText}</p>
        </div>
        <div className="text-xs text-slate-500">
          {new Date().toLocaleString()}
        </div>
      </div>

      <div className="space-y-4">
        {summary.groups.map((group) => (
          <div
            key={group.locationCode}
            className="border border-slate-300 rounded-lg p-3 break-inside-avoid"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-2 mb-2">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-sm">{group.locationCode}</span>
                <span className="text-xs font-semibold">
                  +{group.totalQty} {group.totalQty === 1 ? 'card' : 'cards'}
                </span>
                {group.scanIndexRange && (
                  <span className="text-xs text-slate-600">
                    (Scan {group.scanIndexRange})
                  </span>
                )}
              </div>
              {group.binCurrentCount != null && group.binCapacity != null && (
                <span className="text-xs font-medium text-slate-700">
                  {group.binCurrentCount} / {group.binCapacity} ·{' '}
                  {group.isFull ? 'Full' : 'Open'}
                </span>
              )}
            </div>

            {group.firstCard && (
              <div className="text-xs text-slate-700 mb-2">
                <strong>First:</strong> {group.firstCard}
                {group.lastCard && group.lastCard !== group.firstCard && (
                  <>
                    {' '}
                    → <strong>Last:</strong> {group.lastCard}
                  </>
                )}
              </div>
            )}

            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-1 pr-2">Scan #</th>
                  <th className="py-1 pr-2">Card</th>
                  <th className="py-1 pr-2">Set &amp; #</th>
                  <th className="py-1 pr-2">Finish / Cond</th>
                  <th className="py-1 text-right">Qty</th>
                </tr>
              </thead>
              <tbody>
                {group.items.map((item) => (
                  <tr key={item.id} className="border-b border-slate-100 last:border-0">
                    <td className="py-1 pr-2 font-mono text-slate-500">
                      {item.scanIndex != null ? `#${item.scanIndex}` : '—'}
                    </td>
                    <td className="py-1 pr-2 font-medium">{item.cardName}</td>
                    <td className="py-1 pr-2 text-slate-600">
                      {[item.setName, item.cardNumber ? `#${item.cardNumber}` : null]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </td>
                    <td className="py-1 pr-2 text-slate-600">
                      {[item.finish, item.condition].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="py-1 text-right tabular-nums">{item.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return modalContent;
  }

  return (
    <>
      {createPortal(modalContent, document.body)}
      {createPortal(printContent, document.body)}
    </>
  );
}

function PutAwayBinCard({
  group,
  isFiled,
  isExpanded,
  onToggleFiled,
  onToggleExpand,
}: {
  group: PutAwayLocationGroup;
  isFiled: boolean;
  isExpanded: boolean;
  onToggleFiled: () => void;
  onToggleExpand: () => void;
}) {
  const hasCapacity =
    group.binCurrentCount !== null &&
    group.binCapacity !== null &&
    group.binCapacity > 0;

  return (
    <div
      id={`put-away-bin-${group.locationCode}`}
      className={`rounded-2xl border transition-all overflow-hidden ${
        isFiled
          ? 'border-emerald-300 bg-emerald-50/40 opacity-80'
          : 'border-slate-200 bg-white shadow-sm'
      }`}
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <button
          type="button"
          onClick={onToggleExpand}
          className="flex-1 min-w-0 flex items-start gap-2.5 text-left group"
          aria-expanded={isExpanded}
        >
          <span className="mt-0.5 text-slate-400 group-hover:text-slate-700 transition-colors shrink-0">
            {isExpanded ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-xs font-bold ${
                  group.isUnassigned
                    ? 'border-slate-200 bg-slate-100 text-slate-700'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                }`}
              >
                <MapPin className="h-3 w-3 shrink-0" />
                <span>{group.locationCode}</span>
              </span>

              <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-800 tabular-nums">
                +{group.totalQty} {group.totalQty === 1 ? 'card' : 'cards'}
              </span>

              {hasCapacity && (
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                    group.isFull
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : 'border-emerald-200 bg-emerald-50/70 text-emerald-700'
                  }`}
                >
                  {group.binCurrentCount} / {group.binCapacity} ·{' '}
                  {group.isFull ? 'Full' : 'Open'}
                </span>
              )}

              {group.scanIndexRange && (
                <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
                  Scan {group.scanIndexRange}
                </span>
              )}
            </div>

            {group.firstCard && (
              <p className="text-xs text-slate-600 truncate">
                <span className="font-semibold text-slate-700">First:</span>{' '}
                {group.firstCard}
                {group.lastCard && group.lastCard !== group.firstCard && (
                  <>
                    {' '}
                    <span className="text-slate-400">→</span>{' '}
                    <span className="font-semibold text-slate-700">Last:</span>{' '}
                    {group.lastCard}
                  </>
                )}
              </p>
            )}
          </div>
        </button>

        {/* Mark Bin Filed Checkbox */}
        <div className="inline-flex shrink-0 items-center rounded-xl border border-slate-200 bg-white px-3 py-2 transition-colors hover:border-emerald-300 hover:bg-emerald-50/40">
          <Checkbox
            checked={isFiled}
            onChange={onToggleFiled}
            label={<span className="font-semibold">{isFiled ? 'Filed' : 'Mark Bin Filed'}</span>}
          />
        </div>
      </div>

      {/* Expandable Card List */}
      {isExpanded && (
        <div className="border-t border-slate-100 bg-white divide-y divide-slate-100 max-h-80 overflow-y-auto">
          {group.items.map((item) => {
            const setAndNumber = [
              item.setName,
              item.cardNumber ? `#${item.cardNumber}` : null,
            ]
              .filter(Boolean)
              .join(' · ');
            const finishAndCond = [item.finish, item.condition]
              .filter(Boolean)
              .join(' · ');

            return (
              <div
                key={item.id}
                className="flex items-center gap-3 px-4 py-2.5 text-xs hover:bg-slate-50/60"
              >
                {item.scanIndex != null && (
                  <span className="w-10 shrink-0 font-mono text-[11px] font-semibold text-slate-400 tabular-nums">
                    #{item.scanIndex}
                  </span>
                )}
                {item.imageUrl ? (
                  <img
                    src={item.imageUrl}
                    alt={item.cardName}
                    className="h-9 w-7 rounded object-cover border border-slate-200 shrink-0 bg-slate-100"
                  />
                ) : (
                  <div className="h-9 w-7 rounded border border-slate-200 bg-slate-100 flex items-center justify-center text-[10px] font-semibold text-slate-400 shrink-0">
                    TCG
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900 truncate">
                    {item.cardName}
                  </div>
                  {setAndNumber && (
                    <div className="text-[11px] text-slate-500 truncate">
                      {setAndNumber}
                    </div>
                  )}
                </div>
                {finishAndCond && (
                  <span className="hidden sm:inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 shrink-0">
                    {finishAndCond}
                  </span>
                )}
                <span className="font-semibold text-slate-800 tabular-nums shrink-0">
                  ×{item.quantity}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

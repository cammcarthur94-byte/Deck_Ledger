import {useState} from 'react';
import {Check, HelpCircle, Layers, Trash2, X} from 'lucide-react';
import {FINISH_LABELS, NORMALIZED_FINISH_OPTIONS} from '@/src/lib/scanning/foil-detection';
import {CARD_LANGUAGE_OPTIONS} from '@/src/lib/scanning/language';
import type {StorageLocation} from '@/src/types/domain';

export type BulkEditFieldId =
  | 'cost_basis'
  | 'list_price'
  | 'condition'
  | 'finish'
  | 'language'
  | 'location_id';

export type BulkPricingMode = 'flat' | 'pct_market';

export interface BulkEditApplyPayload {
  field: BulkEditFieldId;
  value: string;
  pricingMode: BulkPricingMode;
  targetScope: 'selected' | 'all_filtered';
}

export const BULK_FIELD_LABELS: Record<BulkEditFieldId, string> = {
  cost_basis: 'Acquisition Cost',
  list_price: 'Listing Price',
  condition: 'Condition',
  finish: 'Finish',
  language: 'Language',
  location_id: 'Location',
};

const CONDITION_OPTIONS = ['NM', 'LP', 'MP', 'HP', 'DMG'] as const;

export function formatBulkValuePreview(
  field: BulkEditFieldId,
  value: string,
  pricingMode: BulkPricingMode,
  currencySymbol: string,
  locations: StorageLocation[],
): string {
  if (field === 'cost_basis' || field === 'list_price') {
    if (pricingMode === 'pct_market') {
      return `${value}% of market price`;
    }
    const num = Number(value);
    return Number.isFinite(num) ? `${currencySymbol}${num.toFixed(2)}` : value;
  }
  if (field === 'finish') {
    return FINISH_LABELS[value as keyof typeof FINISH_LABELS] ?? value;
  }
  if (field === 'location_id') {
    if (!value) return 'Unassigned';
    const loc = locations.find((l) => l.id === value);
    return loc ? `${loc.name} (${loc.prefix})` : value;
  }
  return value;
}

interface BulkConfirmModalProps {
  open: boolean;
  fieldLabel: string;
  valuePreview: string;
  rowCount: number;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function BulkConfirmModal({
  open,
  fieldLabel,
  valuePreview,
  rowCount,
  busy = false,
  onConfirm,
  onCancel,
}: BulkConfirmModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-confirm-title"
      onClick={() => !busy && onCancel()}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 id="bulk-confirm-title" className="text-base font-bold text-slate-900">
              Apply {fieldLabel} to {rowCount} cards?
            </h3>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              This will update <strong>{fieldLabel}</strong> to{' '}
              <strong className="text-emerald-700">{valuePreview}</strong> across all{' '}
              <strong className="tabular-nums">{rowCount}</strong> currently shown cards.
              Hidden cards outside your active filters will not be modified.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close confirmation"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:min-h-[36px] sm:min-w-[36px]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="min-h-[40px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {busy ? 'Applying...' : `Apply to ${rowCount} Cards`}
          </button>
        </div>
      </div>
    </div>
  );
}

interface InlineBulkApplyFooterProps {
  selectedCount: number;
  filteredCount: number;
  onApplySelected: () => void;
  onApplyAllFiltered: () => void;
}

export function InlineBulkApplyFooter({
  selectedCount,
  filteredCount,
  onApplySelected,
  onApplyAllFiltered,
}: InlineBulkApplyFooterProps) {
  return (
    <div
      className="mt-1.5 flex flex-wrap items-center gap-1.5"
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        disabled={selectedCount === 0}
        onClick={(e) => {
          e.stopPropagation();
          onApplySelected();
        }}
        className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/50 disabled:opacity-40 whitespace-nowrap"
      >
        Apply to {selectedCount} selected
      </button>
      <button
        type="button"
        disabled={filteredCount === 0}
        onClick={(e) => {
          e.stopPropagation();
          onApplyAllFiltered();
        }}
        className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/50 disabled:opacity-40 whitespace-nowrap"
      >
        Apply to all ({filteredCount})
      </button>
    </div>
  );
}

interface BulkEditBarProps {
  selectedCount: number;
  filteredCount: number;
  locations: StorageLocation[];
  currencySymbol: string;
  open: boolean;
  onToggleOpen: () => void;
  onClearSelection?: () => void;
  onDeleteSelected?: () => void;
  busy?: boolean;
  hideWhenEmpty?: boolean;
  onApply: (payload: BulkEditApplyPayload) => Promise<void>;
  onSetPhotoSource?: (source: 'auto' | 'scan' | 'catalog') => void;
  onCreateLot?: () => void;
}

export function BulkEditBar({
  selectedCount,
  filteredCount,
  locations,
  currencySymbol,
  open,
  onToggleOpen,
  onClearSelection,
  onDeleteSelected,
  busy = false,
  hideWhenEmpty = false,
  onApply,
  onSetPhotoSource,
  onCreateLot,
}: BulkEditBarProps) {
  const [field, setField] = useState<BulkEditFieldId>('list_price');
  const [pricingMode, setPricingMode] = useState<BulkPricingMode>('flat');
  const [value, setValue] = useState<string>('');
  const [tipOpen, setTipOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    targetScope: 'selected' | 'all_filtered';
    rowCount: number;
  } | null>(null);

  const isPriceField = field === 'cost_basis' || field === 'list_price';

  const handleFieldChange = (nextField: BulkEditFieldId) => {
    setField(nextField);
    setPricingMode('flat');
    if (nextField === 'condition') setValue('NM');
    else if (nextField === 'finish') setValue('normal');
    else if (nextField === 'language') setValue('EN');
    else if (nextField === 'location_id') setValue(locations[0]?.id ?? '');
    else setValue('');
  };

  const canApplyValue = (() => {
    if (isPriceField) {
      const parsed = Number(value);
      return value.trim() !== '' && Number.isFinite(parsed) && parsed >= 0;
    }
    if (field === 'location_id') {
      return true;
    }
    return value.trim() !== '';
  })();

  const triggerApply = async (targetScope: 'selected' | 'all_filtered') => {
    if (!canApplyValue) return;
    const count = targetScope === 'selected' ? selectedCount : filteredCount;
    if (count === 0) return;
    if (targetScope === 'all_filtered' && count > 10) {
      setConfirmState({targetScope, rowCount: count});
      return;
    }
    await onApply({field, value, pricingMode, targetScope});
  };

  if (!open && selectedCount === 0) {
    if (hideWhenEmpty) return null;
    return (
      <div className="border-b border-slate-100 bg-white px-4 sm:px-5 py-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onToggleOpen}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40 whitespace-nowrap"
        >
          <Layers className="h-3.5 w-3.5 text-emerald-600" />
          <span>Bulk Edit</span>
        </button>
        <div className="relative">
          <button
            type="button"
            onClick={() => setTipOpen((prev) => !prev)}
            aria-label="Bulk edit tip"
            aria-expanded={tipOpen}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 hover:border-slate-300 hover:text-slate-600 transition-colors"
            title="Bulk edit tips"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
          {tipOpen && (
            <div className="absolute right-0 top-full z-30 mt-1.5 w-64 rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-600 shadow-lg">
              Tip: Check rows or click any cost, price, condition, finish, or location cell to bulk apply.
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="border-b border-emerald-200/80 bg-emerald-50/40 px-4 sm:px-5 py-2.5 space-y-2">
        {selectedCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-900">
            <span className="font-medium tabular-nums">
              <strong>{selectedCount}</strong> selected ·{' '}
              <span className="text-slate-600">Shift+Click to select a range</span>
            </span>
            {onClearSelection && (
              <button
                type="button"
                onClick={onClearSelection}
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
              >
                Clear
              </button>
            )}
          </div>
        )}
        {onSetPhotoSource && selectedCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-semibold text-emerald-900">Set Photo Source:</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSetPhotoSource('scan')}
              className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-45 sm:min-h-[36px]"
            >
              Use My Photo
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSetPhotoSource('catalog')}
              className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-45 sm:min-h-[36px]"
            >
              Use Catalog Image
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSetPhotoSource('auto')}
              className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-45 sm:min-h-[36px]"
            >
              Auto ($20+ Rule)
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
          <Layers className="h-3.5 w-3.5 text-emerald-700" />
          <span>Bulk Edit</span>
        </div>

        <select
          aria-label="Bulk edit field"
          value={field}
          onChange={(e) => handleFieldChange(e.target.value as BulkEditFieldId)}
          className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none"
        >
          <option value="cost_basis">Acquisition Cost</option>
          <option value="list_price">Listing Price</option>
          <option value="condition">Condition</option>
          <option value="finish">Finish</option>
          <option value="language">Language</option>
          <option value="location_id">Location</option>
        </select>

        {isPriceField && (
          <select
            aria-label="Pricing mode"
            value={pricingMode}
            onChange={(e) => setPricingMode(e.target.value as BulkPricingMode)}
            className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
          >
            <option value="flat">Flat ({currencySymbol})</option>
            <option value="pct_market">% of Market Price</option>
          </select>
        )}

        {isPriceField && (
          <input
            type="number"
            min="0"
            step={pricingMode === 'pct_market' ? '1' : '0.01'}
            aria-label="Bulk edit price value"
            placeholder={pricingMode === 'pct_market' ? 'e.g. 90' : 'e.g. 4.50'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-28 min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none"
          />
        )}

        {field === 'condition' && (
          <select
            aria-label="Bulk edit condition"
            value={value || 'NM'}
            onChange={(e) => setValue(e.target.value)}
            className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
          >
            {CONDITION_OPTIONS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}

        {field === 'finish' && (
          <select
            aria-label="Bulk edit finish"
            value={value || 'normal'}
            onChange={(e) => setValue(e.target.value)}
            className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
          >
            {NORMALIZED_FINISH_OPTIONS.filter((f) => f !== 'unknown').map((f) => (
              <option key={f} value={f}>
                {FINISH_LABELS[f]}
              </option>
            ))}
          </select>
        )}

        {field === 'language' && (
          <select
            aria-label="Bulk edit language"
            value={value || 'EN'}
            onChange={(e) => setValue(e.target.value)}
            className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
          >
            {CARD_LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label} ({opt.value})
              </option>
            ))}
          </select>
        )}

        {field === 'location_id' && (
          <select
            aria-label="Bulk edit location"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
          >
            <option value="">Unassigned</option>
            {locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.name} ({loc.prefix})
              </option>
            ))}
          </select>
        )}

        <div className="flex flex-wrap items-center gap-2 ml-auto">
          <button
            type="button"
            disabled={busy || !canApplyValue || selectedCount === 0}
            onClick={() => void triggerApply('selected')}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Apply to {selectedCount} selected</span>
          </button>
          <button
            type="button"
            disabled={busy || !canApplyValue || filteredCount === 0}
            onClick={() => void triggerApply('all_filtered')}
            className="inline-flex min-h-[36px] items-center rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40 disabled:opacity-45 whitespace-nowrap"
          >
            Apply to All ({filteredCount})
          </button>
          {onCreateLot && selectedCount >= 2 && (
            <button
              type="button"
              disabled={busy}
              onClick={onCreateLot}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-45 whitespace-nowrap"
            >
              <span>Create Lot ({selectedCount})</span>
            </button>
          )}
          {onDeleteSelected && selectedCount > 0 && (
            <>
              <span className="h-px w-full bg-slate-200 sm:h-5 sm:w-px" aria-hidden="true" />
              <button
                type="button"
                disabled={busy}
                onClick={onDeleteSelected}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-45 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove from inventory ({selectedCount})</span>
              </button>
            </>
          )}
          {selectedCount === 0 && (
            <button
              type="button"
              onClick={onToggleOpen}
              aria-label="Close bulk edit bar"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        </div>
      </div>

      <BulkConfirmModal
        open={Boolean(confirmState)}
        fieldLabel={BULK_FIELD_LABELS[field]}
        valuePreview={formatBulkValuePreview(
          field,
          value,
          pricingMode,
          currencySymbol,
          locations,
        )}
        rowCount={confirmState?.rowCount ?? 0}
        busy={busy}
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          if (!confirmState) return;
          const scope = confirmState.targetScope;
          setConfirmState(null);
          await onApply({field, value, pricingMode, targetScope: scope});
        }}
      />
    </>
  );
}

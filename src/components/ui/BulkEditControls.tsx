import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {
  Check,
  ChevronDown,
  Image as ImageIcon,
  Layers,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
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
  open?: boolean;
  onToggleOpen?: () => void;
  onClearSelection?: () => void;
  onDeleteSelected?: () => void;
  busy?: boolean;
  hideWhenEmpty?: boolean;
  onApply: (payload: BulkEditApplyPayload) => Promise<void>;
  onSetPhotoSource?: (source: 'auto' | 'scan' | 'catalog') => void;
  onCreateLot?: () => void;
  onBulkList?: () => void;
}

const ACTION_BUTTON_CLASS =
  'inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-45';

export function BulkEditBar({
  selectedCount,
  filteredCount,
  locations,
  currencySymbol,
  onClearSelection,
  onDeleteSelected,
  busy = false,
  onApply,
  onSetPhotoSource,
  onCreateLot,
  onBulkList,
}: BulkEditBarProps) {
  const [field, setField] = useState<BulkEditFieldId>('list_price');
  const [pricingMode, setPricingMode] = useState<BulkPricingMode>('flat');
  const [value, setValue] = useState<string>('');
  const [confirmState, setConfirmState] = useState<{
    targetScope: 'selected' | 'all_filtered';
    rowCount: number;
  } | null>(null);
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [bulkMenuPos, setBulkMenuPos] = useState({top: 0, right: 8});
  const [photoMenuPos, setPhotoMenuPos] = useState({top: 0, right: 8});
  const bulkButtonRef = useRef<HTMLButtonElement>(null);
  const bulkMenuRef = useRef<HTMLDivElement>(null);
  const photoButtonRef = useRef<HTMLButtonElement>(null);
  const photoMenuRef = useRef<HTMLDivElement>(null);

  const isPriceField = field === 'cost_basis' || field === 'list_price';

  const anchorFor = (
    button: HTMLButtonElement | null,
    menuWidth: number,
    menuHeight: number,
  ) => {
    const rect = button?.getBoundingClientRect();
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768;
    const maxRight = Math.max(8, Math.round(viewportWidth - menuWidth - 8));
    const rawRight = Math.max(
      8,
      Math.round(viewportWidth - (rect?.right ?? viewportWidth - 8)),
    );
    const right = Math.min(rawRight, maxRight);
    const below = Math.round((rect?.bottom ?? 0) + 6);
    const top =
      rect && below + menuHeight > viewportHeight - 8
        ? Math.max(8, Math.round(rect.top - 6 - menuHeight))
        : below;
    return {top, right};
  };

  const toggleBulkMenu = () => {
    const next = !bulkMenuOpen;
    setPhotoMenuOpen(false);
    if (next) {
      const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
      setBulkMenuPos(
        anchorFor(bulkButtonRef.current, Math.min(336, viewportWidth - 16), 230),
      );
    }
    setBulkMenuOpen(next);
  };

  const togglePhotoMenu = () => {
    const next = !photoMenuOpen;
    setBulkMenuOpen(false);
    if (next) setPhotoMenuPos(anchorFor(photoButtonRef.current, 224, 140));
    setPhotoMenuOpen(next);
  };

  useEffect(() => {
    if (!bulkMenuOpen && !photoMenuOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        bulkMenuOpen &&
        !bulkMenuRef.current?.contains(target) &&
        !bulkButtonRef.current?.contains(target)
      ) {
        setBulkMenuOpen(false);
      }
      if (
        photoMenuOpen &&
        !photoMenuRef.current?.contains(target) &&
        !photoButtonRef.current?.contains(target)
      ) {
        setPhotoMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setBulkMenuOpen(false);
        setPhotoMenuOpen(false);
      }
    };
    const closeMenus = () => {
      setBulkMenuOpen(false);
      setPhotoMenuOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', closeMenus);
    window.addEventListener('scroll', closeMenus, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', closeMenus);
      window.removeEventListener('scroll', closeMenus, true);
    };
  }, [bulkMenuOpen, photoMenuOpen]);

  if (selectedCount === 0) {
    return null;
  }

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
    setBulkMenuOpen(false);
  };

  return (
    <>
      <div
        data-selection-bar="true"
        className="flex flex-nowrap items-center justify-between gap-2 text-xs text-emerald-900"
      >
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="font-semibold tabular-nums">
            <strong>{selectedCount}</strong> selected
          </span>
          <span aria-hidden="true" className="text-emerald-700/50">
            ·
          </span>
          {onClearSelection && (
            <button
              type="button"
              onClick={onClearSelection}
              className="font-semibold text-emerald-700 hover:text-emerald-800 hover:underline whitespace-nowrap"
            >
              Clear
            </button>
          )}
        </div>

        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            ref={bulkButtonRef}
            type="button"
            onClick={toggleBulkMenu}
            aria-haspopup="dialog"
            aria-expanded={bulkMenuOpen}
            className={`${ACTION_BUTTON_CLASS} border border-emerald-200 bg-white text-emerald-900 hover:bg-emerald-50`}
          >
            <Layers className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
            <span>Bulk Edit</span>
            <ChevronDown className="h-3.5 w-3.5 text-emerald-700/70" aria-hidden="true" />
          </button>

          {onSetPhotoSource && (
            <button
              ref={photoButtonRef}
              type="button"
              onClick={togglePhotoMenu}
              disabled={busy}
              aria-haspopup="menu"
              aria-expanded={photoMenuOpen}
              className={`${ACTION_BUTTON_CLASS} border border-emerald-200 bg-white text-emerald-900 hover:bg-emerald-50`}
            >
              <ImageIcon className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              <span>Photo Source</span>
              <ChevronDown className="h-3.5 w-3.5 text-emerald-700/70" aria-hidden="true" />
            </button>
          )}

          {onCreateLot && selectedCount >= 2 && (
            <button
              type="button"
              disabled={busy}
              onClick={onCreateLot}
              className={`${ACTION_BUTTON_CLASS} border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create Lot ({selectedCount})</span>
            </button>
          )}

          {onBulkList && (
            <button
              type="button"
              disabled={busy}
              onClick={onBulkList}
              className={`${ACTION_BUTTON_CLASS} bg-emerald-600 text-white hover:bg-emerald-700`}
            >
              <Tag className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Bulk List ({selectedCount})</span>
            </button>
          )}

          {onDeleteSelected && (
            <button
              type="button"
              disabled={busy}
              onClick={onDeleteSelected}
              title="Remove from inventory"
              className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-xl text-red-600 transition-colors hover:bg-red-50 hover:text-red-700 disabled:opacity-45"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">Remove from inventory ({selectedCount})</span>
            </button>
          )}
        </div>
      </div>

      {bulkMenuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
        <div
          ref={bulkMenuRef}
          role="dialog"
          aria-label="Bulk edit"
          style={{position: 'fixed', top: bulkMenuPos.top, right: bulkMenuPos.right}}
          className="z-[70] w-[min(21rem,calc(100vw-1.5rem))] space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-2xl"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <Layers className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
            <span>Bulk Edit</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label
              className={`block text-[11px] font-medium text-slate-600 ${
                isPriceField ? '' : 'col-span-2'
              }`}
            >
              Field
              <select
                aria-label="Bulk edit field"
                value={field}
                onChange={(e) => handleFieldChange(e.target.value as BulkEditFieldId)}
                className="mt-1 min-h-[36px] w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none"
              >
                <option value="cost_basis">Acquisition Cost</option>
                <option value="list_price">Listing Price</option>
                <option value="condition">Condition</option>
                <option value="finish">Finish</option>
                <option value="language">Language</option>
                <option value="location_id">Location</option>
              </select>
            </label>
            {isPriceField && (
              <label className="block text-[11px] font-medium text-slate-600">
                Mode
                <select
                  aria-label="Pricing mode"
                  value={pricingMode}
                  onChange={(e) => setPricingMode(e.target.value as BulkPricingMode)}
                  className="mt-1 min-h-[36px] w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
                >
                  <option value="flat">Flat ({currencySymbol})</option>
                  <option value="pct_market">% of Market Price</option>
                </select>
              </label>
            )}
          </div>

          <label className="block text-[11px] font-medium text-slate-600">
            Value
            {isPriceField && (
              <input
                type="number"
                min="0"
                step={pricingMode === 'pct_market' ? '1' : '0.01'}
                aria-label="Bulk edit price value"
                placeholder={pricingMode === 'pct_market' ? 'e.g. 90' : 'e.g. 4.50'}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="mt-1 min-h-[36px] w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none"
              />
            )}
            {field === 'condition' && (
              <select
                aria-label="Bulk edit condition"
                value={value || 'NM'}
                onChange={(e) => setValue(e.target.value)}
                className="mt-1 min-h-[36px] w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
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
                className="mt-1 min-h-[36px] w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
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
                className="mt-1 min-h-[36px] w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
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
                className="mt-1 min-h-[36px] w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
              >
                <option value="">Unassigned</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} ({loc.prefix})
                  </option>
                ))}
              </select>
            )}
          </label>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-2">
            <button
              type="button"
              disabled={busy || !canApplyValue || selectedCount === 0}
              onClick={() => void triggerApply('selected')}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Apply to {selectedCount}</span>
            </button>
            <button
              type="button"
              disabled={busy || !canApplyValue || filteredCount === 0}
              onClick={() => void triggerApply('all_filtered')}
              className="inline-flex min-h-[36px] items-center rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40 disabled:opacity-45 whitespace-nowrap"
            >
              <span>Apply to All ({filteredCount})</span>
            </button>
          </div>
        </div>,
        document.body,
      )}

      {photoMenuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
        <div
          ref={photoMenuRef}
          role="menu"
          aria-label="Photo source"
          style={{position: 'fixed', top: photoMenuPos.top, right: photoMenuPos.right}}
          className="z-[70] w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl"
        >
          {(
            [
              {source: 'scan', label: 'Use My Photo'},
              {source: 'catalog', label: 'Use Catalog Image'},
              {source: 'auto', label: 'Auto ($20+ Rule)'},
            ] as const
          ).map((option) => (
            <button
              key={option.source}
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => {
                onSetPhotoSource?.(option.source);
                setPhotoMenuOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-900 disabled:opacity-45"
            >
              <ImageIcon className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>{option.label}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}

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
          setBulkMenuOpen(false);
        }}
      />
    </>
  );
}

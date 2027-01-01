import {Layers, Minus, PackagePlus, Plus, Search, Trash2, X} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {useFocusTrap} from '@/src/hooks/useFocusTrap';
import {useToast} from '@/src/components/ui/ToastProvider';
import {
  generateBundleSku,
  type BuildBundleLotInput,
} from '@/src/lib/catalog/inventoryHealth';
import {formatMoney} from '@/src/lib/currency';
import type {InventoryItem, StorageLocation, SupportedCurrency} from '@/src/types/domain';

interface LotBundleBuilderModalProps {
  open: boolean;
  inventoryItems: InventoryItem[];
  storageLocations: StorageLocation[];
  currency: SupportedCurrency;
  initialItemIds?: string[];
  onClose: () => void;
  onSubmit: (input: BuildBundleLotInput) => Promise<void>;
}

const TITLE_PRESETS = [
  '10x Modern Staples Playlot',
  'Complete Common/Uncommon Set',
  'Bulk Clearance Playlot',
];

export function LotBundleBuilderModal({
  open,
  inventoryItems,
  storageLocations,
  currency,
  initialItemIds,
  onClose,
  onSubmit,
}: LotBundleBuilderModalProps) {
  const {pushToast} = useToast();
  const [search, setSearch] = useState('');
  const [title, setTitle] = useState('');
  const [sku, setSku] = useState(() => generateBundleSku());
  const [category, setCategory] = useState('Magic: The Gathering');
  const [setName, setSetName] = useState('Custom Bundle / Lot');
  const [lotCopies, setLotCopies] = useState(1);
  const [locationId, setLocationId] = useState<string>('');
  const [listPriceInput, setListPriceInput] = useState<string>('');
  const [priceManuallyEdited, setPriceManuallyEdited] = useState(false);
  const [selectedQtyMap, setSelectedQtyMap] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open, onClose);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  const availableItems = useMemo(
    () =>
      inventoryItems.filter(
        (item) => item.quantity > 0 && item.status !== 'sold_out' && item.status !== 'archived',
      ),
    [inventoryItems],
  );

  useEffect(() => {
    if (!open) return;
    setSku(generateBundleSku());
    setLotCopies(1);
    setPriceManuallyEdited(false);
    const nextMap: Record<string, number> = {};
    if (initialItemIds && initialItemIds.length > 0) {
      for (const id of initialItemIds) {
        const found = availableItems.find((i) => i.id === id);
        if (found) {
          nextMap[id] = 1;
        }
      }
      const firstMatch = availableItems.find((i) => initialItemIds.includes(i.id));
      if (firstMatch) {
        setCategory(firstMatch.category);
      }
    }
    setSelectedQtyMap(nextMap);
  }, [open, initialItemIds, availableItems]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const selectedEntries = useMemo(() => {
    const byId = new Map(availableItems.map((i) => [i.id, i]));
    return Object.entries(selectedQtyMap)
      .map(([id, qty]) => ({item: byId.get(id), qty}))
      .filter((entry): entry is {item: InventoryItem; qty: number} =>
        Boolean(entry.item) && entry.qty > 0,
      );
  }, [availableItems, selectedQtyMap]);

  const totals = useMemo(() => {
    let cost = 0;
    let market = 0;
    let cardsPerLot = 0;
    let maxCopies = selectedEntries.length > 0 ? Infinity : 1;

    for (const {item, qty} of selectedEntries) {
      cost += item.cost_basis * qty;
      market += (item.market_price ?? item.list_price) * qty;
      cardsPerLot += qty;
      maxCopies = Math.min(maxCopies, Math.floor(item.quantity / qty));
    }

    const suggestedPrice = Math.max(0.5, Math.round(market * 0.85 * 100) / 100);
    return {
      cost: Math.round(cost * 100) / 100,
      market: Math.round(market * 100) / 100,
      cardsPerLot,
      maxCopies: Number.isFinite(maxCopies) ? Math.max(1, maxCopies) : 1,
      suggestedPrice,
    };
  }, [selectedEntries]);

  useEffect(() => {
    if (!priceManuallyEdited && selectedEntries.length > 0) {
      setListPriceInput(totals.suggestedPrice.toFixed(2));
    }
  }, [priceManuallyEdited, selectedEntries.length, totals.suggestedPrice]);

  const filteredPicker = useMemo(() => {
    const q = search.trim().toLowerCase();
    return availableItems
      .filter((item) => {
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.set_name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.sku.toLowerCase().includes(q)
        );
      })
      .slice(0, 40);
  }, [availableItems, search]);

  if (!open) {
    return null;
  }

  const requestClose = () => {
    if (!submitting) onClose();
  };

  const toggleItem = (item: InventoryItem) => {
    setSelectedQtyMap((prev) => {
      const next = {...prev};
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = 1;
        if (Object.keys(prev).length === 0) {
          setCategory(item.category);
        }
      }
      return next;
    });
  };

  const updateItemQty = (item: InventoryItem, delta: number) => {
    setSelectedQtyMap((prev) => {
      const current = prev[item.id] ?? 1;
      const maxForOneCopy = Math.max(1, Math.floor(item.quantity / Math.max(1, lotCopies)));
      const nextVal = Math.min(maxForOneCopy, Math.max(1, current + delta));
      return {...prev, [item.id]: nextVal};
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (selectedEntries.length === 0) {
      pushToast({
        tone: 'error',
        title: 'Select at least one card',
        description: 'Pick one or more cards from your inventory to combine into a lot.',
      });
      return;
    }
    const parsedPrice = Number(listPriceInput);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      pushToast({
        tone: 'error',
        title: 'Invalid lot price',
        description: 'Enter a list price greater than $0.00.',
      });
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        title: title.trim() || `${totals.cardsPerLot}x ${category} Bundle Lot`,
        sku: sku.trim(),
        category,
        setName,
        listPrice: parsedPrice,
        lotCopies: Math.min(lotCopies, totals.maxCopies),
        locationId: locationId || null,
        components: selectedEntries.map(({item, qty}) => ({
          itemId: item.id,
          quantityPerLot: qty,
        })),
      });
      onClose();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Could not build lot',
        description: err instanceof Error ? err.message : 'Please check component quantities.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Lot and Bundle Builder"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-xs sm:p-6"
      onClick={requestClose}
    >
      <div
        ref={dialogRef}
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-4xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden sm:max-h-[calc(100dvh-3rem)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <Layers className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Lot &amp; Bundle Builder</h2>
              <p className="text-xs text-slate-500">
                Combine singles or bulk into one sellable SKU with automatic stock deduction.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={requestClose}
            aria-label="Close Lot & Bundle Builder"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[36px] sm:min-w-[36px]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Component Card Picker */}
            <div className="lg:col-span-6 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-800">
                  1. Pick Cards to Include ({selectedEntries.length} selected)
                </label>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by card name, set, SKU, or game..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                {filteredPicker.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    No matching in-stock cards found.
                  </div>
                ) : (
                  filteredPicker.map((item) => {
                    const isSelected = Boolean(selectedQtyMap[item.id]);
                    return (
                      <div
                        key={item.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 text-xs ${
                          isSelected ? 'bg-emerald-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleItem(item)}
                          className="flex-1 text-left min-w-0"
                        >
                          <p className="font-semibold text-slate-900 truncate">{item.title}</p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {item.category} · {item.set_name} · {item.quantity} avail ·{' '}
                            {formatMoney(item.list_price, currency)}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleItem(item)}
                          className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                            isSelected
                              ? 'bg-emerald-600 text-white'
                              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {isSelected ? 'Added' : 'Add'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right: Selected Manifest & Lot Metadata */}
            <div className="lg:col-span-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                  2. Lot Title &amp; Details
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. 10x Modern Staples Playlot"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {TITLE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTitle(preset)}
                      className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Lot SKU
                  </label>
                  <input
                    type="text"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Set / Theme Label
                  </label>
                  <input
                    type="text"
                    value={setName}
                    onChange={(e) => setSetName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Lot Copies
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={totals.maxCopies}
                    value={lotCopies}
                    onChange={(e) =>
                      setLotCopies(
                        Math.min(totals.maxCopies, Math.max(1, Number(e.target.value) || 1)),
                      )
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Lot Price ({currency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.25"
                    required
                    value={listPriceInput}
                    onChange={(e) => {
                      setPriceManuallyEdited(true);
                      setListPriceInput(e.target.value);
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Storage Box
                  </label>
                  <select
                    value={locationId}
                    onChange={(e) => setLocationId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                  >
                    <option value="">Unassigned</option>
                    {storageLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.prefix})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Selected Manifest */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">
                    Manifest ({totals.cardsPerLot} cards / lot)
                  </span>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    Cost {formatMoney(totals.cost, currency)} · Market{' '}
                    {formatMoney(totals.market, currency)}
                  </span>
                </div>

                {selectedEntries.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">
                    Click &ldquo;Add&rdquo; on cards from the left to assemble your lot.
                  </p>
                ) : (
                  <div className="max-h-36 overflow-y-auto space-y-1.5">
                    {selectedEntries.map(({item, qty}) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <span className="truncate font-medium text-slate-800">{item.title}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateItemQty(item, -1)}
                            aria-label={`Decrease quantity for ${item.title}`}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="w-6 text-center font-semibold tabular-nums">{qty}</span>
                          <button
                            type="button"
                            onClick={() => updateItemQty(item, 1)}
                            aria-label={`Increase quantity for ${item.title}`}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleItem(item)}
                            aria-label={`Remove ${item.title}`}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="sticky bottom-0 z-10 -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <p className="text-xs text-slate-500 tabular-nums">
              Will create <strong>{lotCopies}</strong> lot SKU and deduct{' '}
              <strong>{totals.cardsPerLot * lotCopies}</strong> underlying cards from stock.
            </p>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={requestClose}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || selectedEntries.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <PackagePlus className="h-3.5 w-3.5" />
                <span>{submitting ? 'Building Lot...' : 'Create Lot & Deduct Stock'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

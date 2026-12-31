import {X} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {getCurrencySymbol, type SupportedCurrency} from '@/src/lib/currency';
import {formatCurrency} from '@/src/lib/formatters';
import {
  formatChaosCode,
  getStreamBoxLabel,
  resolveChaosStreamForCard,
} from '@/src/lib/locations/chaosAllocator';
import type {ChaosStream, InventoryItem, StorageLocation} from '@/src/types/domain';

interface AddInventoryModalProps {
  open: boolean;
  orgId: string;
  categories: string[];
  locations: StorageLocation[];
  chaosStreams?: ChaosStream[];
  currency?: SupportedCurrency;
  onClose: () => void;
  onAdd: (payload: {
    item: Omit<InventoryItem, 'id' | 'org_id' | 'created_at' | 'updated_at' | 'location_id' | 'location_slot'>;
    locationId: string | null;
  }) => Promise<void>;
}

export function AddInventoryModal({
  open,
  categories,
  locations,
  chaosStreams = [],
  currency = 'CAD',
  onClose,
  onAdd,
}: AddInventoryModalProps) {
  const activeStreams = useMemo(
    () => chaosStreams.filter((s) => s.is_active),
    [chaosStreams],
  );
  const [sku, setSku] = useState('');
  const [category, setCategory] = useState(categories[0] ?? 'Pokémon');
  const [title, setTitle] = useState('');
  const [setName, setSetName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [condition, setCondition] = useState('NM');
  const [finish, setFinish] = useState('Regular');
  const [quantity, setQuantity] = useState('1');
  const [isBulk, setIsBulk] = useState(false);
  const [costBasis, setCostBasis] = useState('0.00');
  const [marketPrice, setMarketPrice] = useState('0.00');
  const [listPrice, setListPrice] = useState('0.00');
  const [locationId, setLocationId] = useState(
    activeStreams.length > 0 ? 'chaos:auto' : (locations[0]?.id ?? ''),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  if (!open) {
    return null;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const parsedQty = Math.max(0, Number.parseInt(quantity, 10) || 0);
      const cleanSku =
        sku.trim() ||
        `${category.slice(0, 3).toUpperCase().replace(/[^A-Z]/g, 'X')}-${Math.floor(1000 + Math.random() * 9000)}`;
      await onAdd({
        item: {
          sku: cleanSku,
          category,
          title: title.trim(),
          set_name: setName.trim(),
          card_number: cardNumber.trim(),
          condition,
          finish,
          grading_company: null,
          grade_value: null,
          quantity: parsedQty,
          is_bulk: isBulk,
          cost_basis: Number.parseFloat(costBasis) || 0,
          market_price: Number.parseFloat(marketPrice) || 0,
          list_price: Number.parseFloat(listPrice) || 0,
          image_url: null,
          status: parsedQty === 0 ? 'sold_out' : 'in_stock',
          notes: '',
        },
        locationId: locationId || null,
      });
      setSku('');
      setTitle('');
      setSetName('');
      setCardNumber('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save inventory item');
    } finally {
      setSaving(false);
    }
  };

  const selectedLoc = locations.find((l) => l.id === locationId);

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4 overscroll-contain-strict"
      role="dialog"
      aria-modal="true"
      aria-label="Add Inventory Item"
      data-text-entry-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden animate-sheet-up sm:animate-modal-in pb-safe">
        <div className="shrink-0 border-b border-slate-200 px-4 sm:px-6 pt-2.5 sm:pt-4 pb-3.5">
          <div aria-hidden="true" className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-slate-300 sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Add Inventory Item</h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Automatically assigns the next sequential storage slot with capacity rollover.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] min-w-[44px] -mr-2 -mt-1 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              aria-label="Close modal"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto overscroll-contain-strict p-4 sm:p-6 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Card Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">SKU (optional)</label>
              <input
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="Auto-generated if blank"
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Card / Lot Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Charizard ex Special Illustration Rare"
              className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Set / Year</label>
              <input
                type="text"
                value={setName}
                onChange={(e) => setSetName(e.target.value)}
                placeholder="Obsidian Flames"
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Card #</label>
              <input
                type="text"
                value={cardNumber}
                onChange={(e) => setCardNumber(e.target.value)}
                placeholder="223/197"
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Condition</label>
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="NM">NM</option>
                <option value="LP">LP</option>
                <option value="MP">MP</option>
                <option value="HP">HP</option>
                <option value="DMG">DMG</option>
                <option value="Graded">Graded</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Finish</label>
              <input
                type="text"
                value={finish}
                onChange={(e) => setFinish(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Quantity</label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Cost ({getCurrencySymbol(currency)})
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min={0}
                value={costBasis}
                onChange={(e) => setCostBasis(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                List Price ({getCurrencySymbol(currency)})
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min={0}
                value={listPrice}
                onChange={(e) => {
                  setListPrice(e.target.value);
                  if (marketPrice === '0.00') {
                    setMarketPrice(e.target.value);
                  }
                }}
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Storage Location (Slot Rollover Enabled)
              </label>
              <select
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {activeStreams.length > 0 && (
                  <optgroup label="Chaos Streams">
                    <option value="chaos:auto">
                      Auto-Assign by Chaos Rules
                    </option>
                    {activeStreams.map((stream) => (
                      <option key={stream.id} value={`chaos:${stream.id}`}>
                        {stream.prefix} — {stream.name} (Active:{' '}
                        {formatChaosCode(
                          stream.prefix,
                          getStreamBoxLabel(stream),
                          stream.current_bin_number,
                          stream.bin_padding,
                        )}
                        )
                      </option>
                    ))}
                  </optgroup>
                )}
                <option value="">Unassigned</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} ({loc.prefix} · {loc.last_sequence_num}/{loc.max_capacity})
                  </option>
                ))}
              </select>
              {locationId === 'chaos:auto' && activeStreams.length > 0 && (() => {
                const matched = resolveChaosStreamForCard(activeStreams, {
                  game: category,
                  marketPrice: Number.parseFloat(marketPrice) || 0,
                  finish,
                  isGraded: false,
                });
                if (!matched) return null;
                return (
                  <p className="mt-1 text-[11px] font-medium text-emerald-700">
                    Routes to{' '}
                    <span className="font-mono-tabular font-semibold">
                      {formatChaosCode(
                        matched.prefix,
                        getStreamBoxLabel(matched),
                        matched.current_bin_number,
                        matched.bin_padding,
                      )}
                    </span>
                  </p>
                );
              })()}
            </div>
            <label className="flex min-h-[44px] items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isBulk}
                onChange={(e) => setIsBulk(e.target.checked)}
                className="h-5 w-5 rounded border-slate-300 text-blue-600"
              />
              <span>Mark as bulk lot (box/crate SKU)</span>
            </label>
          </div>

          {selectedLoc && selectedLoc.last_sequence_num >= selectedLoc.max_capacity && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {selectedLoc.name} is at full capacity ({selectedLoc.last_sequence_num}/{selectedLoc.max_capacity}). Saving will automatically roll over to {selectedLoc.next_prefix || 'next prefix'}-001.
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
            <span className="text-xs text-slate-500 font-mono-tabular">
              Unit List: {formatCurrency(Number.parseFloat(listPrice) || 0)}
            </span>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 sm:flex-initial min-h-[44px] rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !title.trim()}
                className="flex-1 sm:flex-initial min-h-[44px] rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                {saving ? 'Saving...' : 'Save to Inventory'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}

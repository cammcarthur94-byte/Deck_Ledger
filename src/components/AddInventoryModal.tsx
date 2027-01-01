import {useMemo, useState, type FormEvent} from 'react';
import {Button} from '@/src/components/ui/Button';
import {Checkbox} from '@/src/components/ui/BooleanControls';
import {Field, Input, Select} from '@/src/components/ui/FormControls';
import {Modal} from '@/src/components/ui/Modal';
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
    item: Omit<
      InventoryItem,
      'id' | 'org_id' | 'created_at' | 'updated_at' | 'location_id' | 'location_slot'
    >;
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
  const chaosMatch =
    locationId === 'chaos:auto' && activeStreams.length > 0
      ? resolveChaosStreamForCard(activeStreams, {
          game: category,
          marketPrice: Number.parseFloat(marketPrice) || 0,
          finish,
          isGraded: false,
        })
      : null;

  return (
    <Modal
      onClose={onClose}
      title="Add Inventory Item"
      subtitle="Automatically assigns the next sequential storage slot with capacity rollover."
      ariaLabel="Add Inventory Item"
      maxWidth="max-w-xl"
      mobileSheet
      bodyClassName="p-4 sm:p-6"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="font-mono-tabular text-xs text-slate-500">
            Unit List: {formatCurrency(Number.parseFloat(listPrice) || 0)}
          </span>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <Button
              variant="secondary"
              onClick={onClose}
              className="flex-1 sm:flex-initial"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="add-inventory-form"
              loading={saving}
              disabled={saving || !title.trim()}
              className="flex-1 sm:flex-initial"
            >
              {saving ? 'Saving...' : 'Save to Inventory'}
            </Button>
          </div>
        </div>
      }
    >
      <form
        id="add-inventory-form"
        onSubmit={handleSubmit}
        data-text-entry-modal="true"
        className="space-y-4"
      >
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Card Category">
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1.5"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="SKU (optional)">
            <Input
              type="text"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              placeholder="Auto-generated if blank"
              className="mt-1.5 font-mono-tabular"
            />
          </Field>
        </div>

        <Field label="Card / Lot Title">
          <Input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Charizard ex Special Illustration Rare"
            className="mt-1.5"
          />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Set / Year">
            <Input
              type="text"
              value={setName}
              onChange={(e) => setSetName(e.target.value)}
              placeholder="Obsidian Flames"
              className="mt-1.5"
            />
          </Field>
          <Field label="Card #">
            <Input
              type="text"
              value={cardNumber}
              onChange={(e) => setCardNumber(e.target.value)}
              placeholder="223/197"
              className="mt-1.5 font-mono-tabular"
            />
          </Field>
          <Field label="Condition">
            <Select
              value={condition}
              onChange={(e) => setCondition(e.target.value)}
              className="mt-1.5"
            >
              <option value="NM">NM</option>
              <option value="LP">LP</option>
              <option value="MP">MP</option>
              <option value="HP">HP</option>
              <option value="DMG">DMG</option>
              <option value="Graded">Graded</option>
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Finish">
            <Input
              type="text"
              value={finish}
              onChange={(e) => setFinish(e.target.value)}
              className="mt-1.5"
            />
          </Field>
          <Field label="Quantity">
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              numeric
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="mt-1.5 font-mono-tabular"
            />
          </Field>
          <Field label={`Cost (${getCurrencySymbol(currency)})`}>
            <Input
              type="number"
              inputMode="decimal"
              step="0.01"
              min={0}
              numeric
              value={costBasis}
              onChange={(e) => setCostBasis(e.target.value)}
              className="mt-1.5 font-mono-tabular"
            />
          </Field>
          <Field label={`List Price (${getCurrencySymbol(currency)})`}>
            <Input
              type="number"
              inputMode="decimal"
              step="0.01"
              min={0}
              numeric
              value={listPrice}
              onChange={(e) => {
                setListPrice(e.target.value);
                if (marketPrice === '0.00') {
                  setMarketPrice(e.target.value);
                }
              }}
              className="mt-1.5 font-mono-tabular"
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
          <Field
            label="Storage Location (Slot Rollover Enabled)"
            helper={
              chaosMatch ? (
                <span className="font-medium text-emerald-700">
                  Routes to{' '}
                  <span className="font-mono-tabular font-semibold">
                    {formatChaosCode(
                      chaosMatch.prefix,
                      getStreamBoxLabel(chaosMatch),
                      chaosMatch.current_bin_number,
                      chaosMatch.bin_padding,
                    )}
                  </span>
                </span>
              ) : undefined
            }
          >
            <Select
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              className="mt-1.5"
            >
              {activeStreams.length > 0 && (
                <optgroup label="Chaos Streams">
                  <option value="chaos:auto">Auto-Assign by Chaos Rules</option>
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
            </Select>
          </Field>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs font-medium text-slate-700">
            <Checkbox
              checked={isBulk}
              onChange={(e) => setIsBulk(e.target.checked)}
            />
            <span>Mark as bulk lot (box/crate SKU)</span>
          </label>
        </div>

        {selectedLoc && selectedLoc.last_sequence_num >= selectedLoc.max_capacity && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
            {selectedLoc.name} is at full capacity (
            {selectedLoc.last_sequence_num}/{selectedLoc.max_capacity}). Saving will
            automatically roll over to {selectedLoc.next_prefix || 'next prefix'}-001.
          </div>
        )}
      </form>
    </Modal>
  );
}

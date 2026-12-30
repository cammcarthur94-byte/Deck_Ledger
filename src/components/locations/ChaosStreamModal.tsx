import {Layers, Sparkles, X} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {
  advanceChaosStreamPosition,
  formatChaosCode,
} from '@/src/lib/locations/chaosAllocator';
import type {ChaosRoutingRules, ChaosStream} from '@/src/types/domain';

const DEFAULT_GAME_OPTIONS = [
  'Magic: The Gathering',
  'Pokémon',
  'Yu-Gi-Oh!',
  'One Piece',
  'Disney Lorcana',
  'Flesh and Blood',
  'Star Wars: Unlimited',
  'Dragon Ball Super',
  'Sports Cards',
];

export interface ChaosStreamSavePayload {
  prefix: string;
  name: string;
  current_box_number: number;
  current_bin_number: number;
  bin_padding: number;
  max_cards_per_bin: number;
  max_bins_per_box: number | null;
  routing_rules: ChaosRoutingRules;
  priority: number;
  is_active: boolean;
}

interface ChaosStreamModalProps {
  open: boolean;
  editingStream: ChaosStream | null;
  existingStreams: ChaosStream[];
  onClose: () => void;
  onSave: (payload: ChaosStreamSavePayload, editing: ChaosStream | null) => Promise<void>;
}

export function ChaosStreamModal({
  open,
  editingStream,
  existingStreams,
  onClose,
  onSave,
}: ChaosStreamModalProps) {
  const [prefix, setPrefix] = useState('MTG');
  const [name, setName] = useState('');
  const [boxNumber, setBoxNumber] = useState('1');
  const [binNumber, setBinNumber] = useState('1');
  const [binPadding, setBinPadding] = useState<3 | 4>(4);
  const [maxCardsPerBin, setMaxCardsPerBin] = useState('50');
  const [maxBinsPerBox, setMaxBinsPerBox] = useState('');
  const [selectedGames, setSelectedGames] = useState<string[]>([]);
  const [minMarket, setMinMarket] = useState('');
  const [maxMarket, setMaxMarket] = useState('');
  const [gradedOnly, setGradedOnly] = useState(false);
  const [isDefault, setIsDefault] = useState(false);
  const [priority, setPriority] = useState('100');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    if (editingStream) {
      setPrefix(editingStream.prefix);
      setName(editingStream.name);
      setBoxNumber(String(editingStream.current_box_number));
      setBinNumber(String(editingStream.current_bin_number));
      setBinPadding(editingStream.bin_padding === 3 ? 3 : 4);
      setMaxCardsPerBin(String(editingStream.max_cards_per_bin));
      setMaxBinsPerBox(
        editingStream.max_bins_per_box != null
          ? String(editingStream.max_bins_per_box)
          : '',
      );
      setSelectedGames(editingStream.routing_rules?.games ?? []);
      setMinMarket(
        editingStream.routing_rules?.minMarket != null
          ? String(editingStream.routing_rules.minMarket)
          : '',
      );
      setMaxMarket(
        editingStream.routing_rules?.maxMarket != null
          ? String(editingStream.routing_rules.maxMarket)
          : '',
      );
      setGradedOnly(editingStream.routing_rules?.isGraded === true);
      setIsDefault(Boolean(editingStream.routing_rules?.isDefault));
      setPriority(String(editingStream.priority));
    } else {
      setPrefix('MTG');
      setName('Magic Singles');
      setBoxNumber('1');
      setBinNumber('1');
      setBinPadding(4);
      setMaxCardsPerBin('50');
      setMaxBinsPerBox('');
      setSelectedGames([]);
      setMinMarket('');
      setMaxMarket('');
      setGradedOnly(false);
      setIsDefault(existingStreams.length === 0);
      setPriority(String((existingStreams.length + 1) * 10));
    }
  }, [open, editingStream, existingStreams.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  const parsedBox = Math.max(1, Number.parseInt(boxNumber, 10) || 1);
  const parsedBin = Math.max(1, Number.parseInt(binNumber, 10) || 1);
  const parsedMaxCards = Math.max(1, Number.parseInt(maxCardsPerBin, 10) || 50);
  const parsedMaxBins = maxBinsPerBox.trim()
    ? Math.max(1, Number.parseInt(maxBinsPerBox, 10) || 1)
    : null;
  const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'BOX';

  const {currentCode, nextCode} = useMemo(() => {
    const previewStream: ChaosStream = {
      id: 'preview',
      org_id: 'preview',
      prefix: cleanPrefix,
      name: name.trim() || cleanPrefix,
      current_box_number: parsedBox,
      current_bin_number: parsedBin,
      bin_padding: binPadding,
      max_cards_per_bin: parsedMaxCards,
      max_bins_per_box: parsedMaxBins,
      routing_rules: {},
      priority: 100,
      is_active: true,
      created_at: '',
      updated_at: '',
    };
    const next = advanceChaosStreamPosition(previewStream, 'next_bin');
    return {
      currentCode: formatChaosCode(cleanPrefix, parsedBox, parsedBin, binPadding),
      nextCode: formatChaosCode(
        cleanPrefix,
        next.current_box_number,
        next.current_bin_number,
        binPadding,
      ),
    };
  }, [cleanPrefix, name, parsedBox, parsedBin, binPadding, parsedMaxCards, parsedMaxBins]);

  if (!open) return null;

  const toggleGame = (game: string) => {
    setSelectedGames((prev) =>
      prev.includes(game) ? prev.filter((g) => g !== game) : [...prev, game],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!cleanPrefix) {
      setError('Prefix is required.');
      return;
    }
    const duplicate = existingStreams.find(
      (s) =>
        s.id !== editingStream?.id &&
        s.prefix.trim().toUpperCase() === cleanPrefix,
    );
    if (duplicate) {
      setError(`Prefix "${cleanPrefix}" already exists.`);
      return;
    }

    const parsedMin = minMarket.trim() ? Number.parseFloat(minMarket) : null;
    const parsedMax = maxMarket.trim() ? Number.parseFloat(maxMarket) : null;
    const rules: ChaosRoutingRules = {
      ...(selectedGames.length > 0 ? {games: selectedGames} : {}),
      ...(parsedMin != null && Number.isFinite(parsedMin) ? {minMarket: parsedMin} : {}),
      ...(parsedMax != null && Number.isFinite(parsedMax) ? {maxMarket: parsedMax} : {}),
      ...(gradedOnly ? {isGraded: true} : {}),
      ...(isDefault ? {isDefault: true} : {}),
    };

    setSaving(true);
    try {
      await onSave(
        {
          prefix: cleanPrefix,
          name: name.trim() || `${cleanPrefix} Stream`,
          current_box_number: parsedBox,
          current_bin_number: parsedBin,
          bin_padding: binPadding,
          max_cards_per_bin: parsedMaxCards,
          max_bins_per_box: parsedMaxBins,
          routing_rules: rules,
          priority: Math.max(1, Number.parseInt(priority, 10) || 100),
          is_active: true,
        },
        editingStream,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save chaos prefix');
    } finally {
      setSaving(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chaos-stream-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="animate-sheet-up sm:animate-modal-in flex max-h-[90vh] w-full sm:max-w-xl flex-col rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h2 id="chaos-stream-modal-title" className="text-base font-bold text-slate-900">
                {editingStream ? `Edit ${editingStream.prefix} Box Prefix` : 'New Box Prefix'}
              </h2>
              <p className="text-xs text-slate-500">
                Structured [PREFIX]-[BOX#]-[BIN#] auto-rollover stream
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {/* Live Preview Banner */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
            <div className="flex items-center gap-1.5 font-semibold">
              <Sparkles className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              <span>
                Next assigned slot: <strong className="font-mono-tabular">{currentCode}</strong>{' '}
                (rolls to <strong className="font-mono-tabular">{nextCode}</strong> after{' '}
                {parsedMaxCards} cards)
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Prefix *
              </label>
              <input
                type="text"
                required
                maxLength={10}
                value={prefix}
                onChange={(e) => setPrefix(e.target.value.toUpperCase())}
                placeholder="MTG"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono-tabular text-sm font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Label *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Magic Singles"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Starting Box #
              </label>
              <input
                type="number"
                min={1}
                value={boxNumber}
                onChange={(e) => setBoxNumber(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Starting Bin #
              </label>
              <input
                type="number"
                min={1}
                value={binNumber}
                onChange={(e) => setBinNumber(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Max Cards / Bin
              </label>
              <input
                type="number"
                min={1}
                value={maxCardsPerBin}
                onChange={(e) => setMaxCardsPerBin(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Max Bins / Box
              </label>
              <input
                type="number"
                min={1}
                value={maxBinsPerBox}
                onChange={(e) => setMaxBinsPerBox(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Bin Digits
              </label>
              <div className="grid grid-cols-2 gap-2">
                {([3, 4] as const).map((digits) => (
                  <button
                    key={digits}
                    type="button"
                    onClick={() => setBinPadding(digits)}
                    className={`rounded-xl border px-3 py-2 font-mono-tabular text-xs font-semibold transition-colors ${
                      binPadding === digits
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {digits === 3 ? '031 (3 digits)' : '0031 (4 digits)'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Routing Priority (lower = first)
              </label>
              <input
                type="number"
                min={1}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-100 pt-3">
            <div className="text-xs font-semibold text-slate-700">Routing Rules (Optional)</div>
            <div className="flex flex-wrap gap-1.5">
              {DEFAULT_GAME_OPTIONS.map((game) => {
                const active = selectedGames.includes(game);
                return (
                  <button
                    key={game}
                    type="button"
                    onClick={() => toggleGame(game)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      active
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {game}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Min Market ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={minMarket}
                  onChange={(e) => setMinMarket(e.target.value)}
                  placeholder="Any"
                  className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Max Market ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={maxMarket}
                  onChange={(e) => setMaxMarket(e.target.value)}
                  placeholder="Any"
                  className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gradedOnly}
                  onChange={(e) => setGradedOnly(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span>Graded Only</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span>Set as Default fallback stream</span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingStream ? 'Save Prefix' : 'Create Box Prefix'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
}

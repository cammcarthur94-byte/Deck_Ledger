import {
  ChevronDown,
  ChevronRight,
  Layers,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {
  advanceChaosStreamPosition,
  formatChaosCode,
  getStreamBoxLabel,
  normalizeBoxLabel,
} from '@/src/lib/locations/chaosAllocator';
import type {ChaosRoutingRules, ChaosStream} from '@/src/types/domain';

const PRIMARY_GAME_OPTIONS = [
  'Magic: The Gathering',
  'Pokémon',
  'Yu-Gi-Oh!',
  'One Piece',
  'Disney Lorcana',
  'Flesh and Blood',
  'Star Wars: Unlimited',
  'Sports Cards',
];

const EXTRA_GAME_OPTIONS = [
  'Pokémon Japan',
  'Digimon',
  'Dragon Ball Super',
  'Union Arena',
  'Gundam Card Game',
  'Grand Archive',
  'Final Fantasy TCG',
  'Riftbound',
  'Naruto',
];

const ALL_GAME_OPTIONS = [...PRIMARY_GAME_OPTIONS, ...EXTRA_GAME_OPTIONS];

const INPUT_CLASS =
  'w-full border border-slate-300 bg-white rounded-lg px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20';

export interface ChaosStreamSavePayload {
  prefix: string;
  name: string;
  current_box_number: number;
  current_box_label: string;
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
  const [boxLabel, setBoxLabel] = useState('1');
  const [binNumber, setBinNumber] = useState('1');
  const [binPadding, setBinPadding] = useState<3 | 4>(4);
  const [maxCardsPerBin, setMaxCardsPerBin] = useState('50');
  const [maxBinsPerBox, setMaxBinsPerBox] = useState('');
  const [selectedGames, setSelectedGames] = useState<string[]>([]);
  const [moreGamesOpen, setMoreGamesOpen] = useState(false);
  const [gameSearch, setGameSearch] = useState('');
  const [minMarket, setMinMarket] = useState('');
  const [maxMarket, setMaxMarket] = useState('');
  const [gradedOnly, setGradedOnly] = useState(false);
  const [isDefault, setIsDefault] = useState(false);
  const [priority, setPriority] = useState('100');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    setAdvancedOpen(false);
    setMoreGamesOpen(false);
    setGameSearch('');
    if (editingStream) {
      setPrefix(editingStream.prefix);
      setName(editingStream.name);
      setBoxLabel(getStreamBoxLabel(editingStream));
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
      setBoxLabel('1');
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

  const cleanBoxLabel = normalizeBoxLabel(boxLabel);
  const parsedBoxNumber = /^\d+$/.test(cleanBoxLabel)
    ? Math.max(1, Number.parseInt(cleanBoxLabel, 10) || 1)
    : editingStream?.current_box_number ?? 1;
  const parsedBin = Math.max(1, Number.parseInt(binNumber, 10) || 1);
  const parsedMaxCards = Math.max(1, Number.parseInt(maxCardsPerBin, 10) || 50);
  const parsedMaxBins = maxBinsPerBox.trim()
    ? Math.max(1, Number.parseInt(maxBinsPerBox, 10) || 1)
    : null;
  const parsedPriority = Math.max(1, Number.parseInt(priority, 10) || 100);
  const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'BOX';

  const {currentCode, nextCode, nextBoxCode} = useMemo(() => {
    const previewStream: ChaosStream = {
      id: 'preview',
      org_id: 'preview',
      prefix: cleanPrefix,
      name: name.trim() || cleanPrefix,
      current_box_number: parsedBoxNumber,
      current_box_label: cleanBoxLabel,
      current_bin_number: parsedBin,
      bin_padding: binPadding,
      max_cards_per_bin: parsedMaxCards,
      max_bins_per_box: parsedMaxBins,
      routing_rules: {},
      priority: parsedPriority,
      is_active: true,
      created_at: '',
      updated_at: '',
    };
    const nextBinPos = advanceChaosStreamPosition(previewStream, 'next_bin');
    const nextBoxPos = advanceChaosStreamPosition(previewStream, 'new_box');
    return {
      currentCode: formatChaosCode(cleanPrefix, cleanBoxLabel, parsedBin, binPadding),
      nextCode: formatChaosCode(
        cleanPrefix,
        getStreamBoxLabel(nextBinPos),
        nextBinPos.current_bin_number,
        binPadding,
      ),
      nextBoxCode: formatChaosCode(
        cleanPrefix,
        getStreamBoxLabel(nextBoxPos),
        nextBoxPos.current_bin_number,
        binPadding,
      ),
    };
  }, [
    cleanPrefix,
    name,
    cleanBoxLabel,
    parsedBoxNumber,
    parsedBin,
    binPadding,
    parsedMaxCards,
    parsedMaxBins,
    parsedPriority,
  ]);

  const visiblePillGames = useMemo(() => {
    const extraSelected = selectedGames.filter(
      (g) => !PRIMARY_GAME_OPTIONS.includes(g),
    );
    return [...PRIMARY_GAME_OPTIONS, ...extraSelected];
  }, [selectedGames]);

  const filteredExtraGames = useMemo(() => {
    const q = gameSearch.trim().toLowerCase();
    return ALL_GAME_OPTIONS.filter(
      (g) =>
        !visiblePillGames.includes(g) &&
        (!q || g.toLowerCase().includes(q)),
    );
  }, [gameSearch, visiblePillGames]);

  if (!open) return null;

  const toggleGame = (game: string) => {
    setSelectedGames((prev) =>
      prev.includes(game) ? prev.filter((g) => g !== game) : [...prev, game],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const rawPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!rawPrefix) {
      setError('Box Prefix is required (e.g., MTG, PKM, YGO).');
      return;
    }
    if (!name.trim()) {
      setError('Box Label is required (e.g., Magic Singles).');
      return;
    }
    const duplicate = existingStreams.find(
      (s) =>
        s.id !== editingStream?.id &&
        s.prefix.trim().toUpperCase() === rawPrefix,
    );
    if (duplicate) {
      setError(`Prefix "${rawPrefix}" already exists.`);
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
          current_box_number: parsedBoxNumber,
          current_box_label: cleanBoxLabel,
          current_bin_number: parsedBin,
          bin_padding: binPadding,
          max_cards_per_bin: parsedMaxCards,
          max_bins_per_box: parsedMaxBins,
          routing_rules: rules,
          priority: parsedPriority,
          is_active: true,
        },
        editingStream,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save box prefix');
    } finally {
      setSaving(false);
    }
  };

  const advancedSummary = `Priority ${parsedPriority}`;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chaos-stream-modal-title"
    >
      <div className="animate-sheet-up sm:animate-modal-in flex max-h-[100dvh] w-full sm:max-w-3xl flex-col rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4 bg-white">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 mt-0.5">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h2 id="chaos-stream-modal-title" className="text-base font-bold text-slate-900">
                {editingStream ? `Edit ${editingStream.prefix} Box Prefix` : 'New Box Prefix'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Set up how cards are numbered and grouped into physical boxes and dividers.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Top Live Preview Banner (Pinned directly under header) */}
        <div className="border-b border-emerald-200/80 bg-emerald-50/90 px-6 py-3">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-emerald-950">
            <Sparkles className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
            <span className="font-semibold">Next slot:</span>
            <span className="inline-flex items-center rounded-md border border-emerald-300 bg-white px-2 py-0.5 font-mono text-xs font-bold text-emerald-800 shadow-2xs tabular-nums">
              {currentCode}
            </span>
            <span className="text-emerald-700 font-semibold">→</span>
            <span className="text-emerald-900">rolls to</span>
            <span className="inline-flex items-center rounded-md border border-emerald-300 bg-white px-2 py-0.5 font-mono text-xs font-bold text-emerald-800 shadow-2xs tabular-nums">
              {nextCode}
            </span>
            <span className="text-emerald-900 tabular-nums">
              after {parsedMaxCards} {parsedMaxCards === 1 ? 'card' : 'cards'}
            </span>
            <span className="text-emerald-400" aria-hidden="true">
              ·
            </span>
            <span className="text-emerald-900">Next box:</span>
            <span className="inline-flex items-center rounded-md border border-emerald-300 bg-white px-2 py-0.5 font-mono text-xs font-bold text-emerald-800 shadow-2xs tabular-nums">
              {nextBoxCode}
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">

          {/* Section 1 — Box & Bin Setup */}
          <section className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-4 space-y-3.5">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Box &amp; Bin Setup
              </h3>
            </div>

            {/* Row 1: 2 columns */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="chaos-prefix-input"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Box Prefix *
                </label>
                <input
                  id="chaos-prefix-input"
                  type="text"
                  required
                  maxLength={10}
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value.toUpperCase())}
                  placeholder="MTG"
                  className={`${INPUT_CLASS} font-mono font-semibold uppercase`}
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Short code printed on dividers
                </p>
              </div>
              <div>
                <label
                  htmlFor="chaos-label-input"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Box Label *
                </label>
                <input
                  id="chaos-label-input"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Magic Singles"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            {/* Row 2: 3 columns */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label
                  htmlFor="chaos-box-label-input"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Starting Box
                </label>
                <input
                  id="chaos-box-label-input"
                  type="text"
                  maxLength={8}
                  value={boxLabel}
                  onChange={(e) =>
                    setBoxLabel(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8),
                    )
                  }
                  placeholder="e.g., 1, A, or 1A"
                  className={`${INPUT_CLASS} font-mono uppercase`}
                />
              </div>
              <div>
                <label
                  htmlFor="chaos-bin-number-input"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Starting Bin #
                </label>
                <input
                  id="chaos-bin-number-input"
                  type="number"
                  min={1}
                  value={binNumber}
                  onChange={(e) => setBinNumber(e.target.value)}
                  className={`${INPUT_CLASS} tabular-nums`}
                />
              </div>
              <div>
                <label
                  htmlFor="chaos-max-cards-input"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Max Cards per Bin
                </label>
                <input
                  id="chaos-max-cards-input"
                  type="number"
                  min={1}
                  value={maxCardsPerBin}
                  onChange={(e) => setMaxCardsPerBin(e.target.value)}
                  className={`${INPUT_CLASS} tabular-nums`}
                />
                <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                  {parsedMaxCards + 1}th card rolls to next bin
                </p>
              </div>
            </div>

            {/* Row 3: Bin Number Format & Max Bins per Box */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <div className="block text-xs font-semibold text-slate-700 mb-1">
                  Bin Number Format
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {([3, 4] as const).map((digits) => (
                    <button
                      key={digits}
                      type="button"
                      onClick={() => setBinPadding(digits)}
                      className={`rounded-lg border px-2.5 py-2 font-mono text-xs font-semibold whitespace-nowrap transition-colors ${
                        binPadding === digits
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {digits === 3 ? '001 · 3 digits' : '0001 · 4 digits'}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="chaos-max-bins-input"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Max Bins per Box
                </label>
                <input
                  id="chaos-max-bins-input"
                  type="number"
                  min={1}
                  value={maxBinsPerBox}
                  onChange={(e) => setMaxBinsPerBox(e.target.value)}
                  placeholder="100 (optional)"
                  className={`${INPUT_CLASS} tabular-nums`}
                />
              </div>
            </div>
          </section>

          {/* Section 2 — Which Cards Go Here? (Optional) */}
          <section className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-4 space-y-3.5">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Which Cards Go Here? (Optional)
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Automatically send matching cards to this box during scanning.
              </p>
            </div>

            {/* Games Picker */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">Games</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {visiblePillGames.map((game) => {
                  const active = selectedGames.includes(game);
                  return (
                    <button
                      key={game}
                      type="button"
                      onClick={() => toggleGame(game)}
                      className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-emerald-600 bg-emerald-600 text-white shadow-2xs'
                          : 'border border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {game}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setMoreGamesOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:border-emerald-400 hover:text-emerald-700 transition-colors"
                >
                  <Plus className="h-3 w-3" />
                  <span>More games</span>
                </button>
              </div>

              {moreGamesOpen && (
                <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2 shadow-xs">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={gameSearch}
                      onChange={(e) => setGameSearch(e.target.value)}
                      placeholder="Search games (e.g. Digimon, Gundam, Riftbound)..."
                      className="w-full border border-slate-300 bg-white rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                    {filteredExtraGames.length === 0 ? (
                      <span className="text-xs text-slate-400 px-1 py-0.5">
                        No matching games remaining
                      </span>
                    ) : (
                      filteredExtraGames.map((game) => (
                        <button
                          key={game}
                          type="button"
                          onClick={() => toggleGame(game)}
                          className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-emerald-400 hover:bg-emerald-50/50 hover:text-emerald-800 transition-colors"
                        >
                          + {game}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Price Range (2 columns) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="chaos-min-market-input"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Min Market Price
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">
                    $
                  </span>
                  <input
                    id="chaos-min-market-input"
                    type="number"
                    step="0.01"
                    min={0}
                    value={minMarket}
                    onChange={(e) => setMinMarket(e.target.value)}
                    placeholder="Any"
                    className={`${INPUT_CLASS} pl-7 tabular-nums`}
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="chaos-max-market-input"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Max Market Price
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">
                    $
                  </span>
                  <input
                    id="chaos-max-market-input"
                    type="number"
                    step="0.01"
                    min={0}
                    value={maxMarket}
                    onChange={(e) => setMaxMarket(e.target.value)}
                    placeholder="Any"
                    className={`${INPUT_CLASS} pl-7 tabular-nums`}
                  />
                </div>
              </div>
            </div>

            {/* Stacked Checkboxes with 1-line explanations */}
            <div className="space-y-2.5 pt-1">
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={gradedOnly}
                  onChange={(e) => setGradedOnly(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 accent-emerald-600"
                />
                <span className="text-xs font-semibold text-slate-800">
                  Graded slabs only
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 accent-emerald-600"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-800">
                    Use as Default fallback box
                  </span>
                  <span className="block text-[11px] text-slate-500">
                    Catches any card that doesn&apos;t match another box prefix.
                  </span>
                </span>
              </label>
            </div>
          </section>

          {/* Collapsible Advanced Settings (Closed by Default) */}
          <div className="rounded-xl border border-slate-200/80 bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setAdvancedOpen((prev) => !prev)}
              aria-expanded={advancedOpen}
              className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left hover:bg-slate-50 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                {advancedOpen ? (
                  <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />
                )}
                <span className="text-xs font-bold text-slate-700">
                  Advanced Settings
                </span>
              </div>
              {!advancedOpen && (
                <span className="text-[11px] font-medium text-slate-500 truncate tabular-nums">
                  Advanced · {advancedSummary}
                </span>
              )}
            </button>

            {advancedOpen && (
              <div className="border-t border-slate-100 bg-slate-50/50 p-4 space-y-3.5">
                <div className="sm:w-1/2 sm:pr-1.5">
                  <label
                    htmlFor="chaos-priority-input"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Routing Priority
                  </label>
                  <input
                    id="chaos-priority-input"
                    type="number"
                    min={1}
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                    className={`${INPUT_CLASS} tabular-nums`}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Lower numbers run first when matching cards.
                  </p>
                </div>
              </div>
            )}
          </div>

          </div>

          <div className="border-t border-slate-200 bg-white px-6 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] space-y-2.5">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700"
              >
                {error}
              </div>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors sm:min-h-[36px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors sm:min-h-[36px]"
              >
                {saving ? 'Saving...' : editingStream ? 'Save Prefix' : 'Create Box Prefix'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
}

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Image as ImageIcon,
  RotateCw,
  SkipForward,
  Sparkles,
  Trash2,
  ZoomIn,
} from 'lucide-react';
import {
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type {LightboxImageTarget} from '@/src/components/ui/CardTableCells';
import {CommitNumberInput} from '@/src/components/ui/CommitNumberInput';
import {PortalSelect, type PortalSelectOption} from '@/src/components/ui/PortalSelect';
import type {ScanQueueItem} from '@/src/components/views/ScanningView';
import {
  convertAmount,
  formatMoney,
  getOrgCurrencyContext,
  type OrgCurrencyContext,
  type SupportedCurrency,
} from '@/src/lib/currency';
import {
  FINISH_LABELS,
  NORMALIZED_FINISH_OPTIONS,
  type NormalizedFinish,
} from '@/src/lib/scanning/foil-detection';
import {
  autoResolveUniqueCandidateByCollectorNumber,
  formatConfirmPrintingOption,
  resolveReadableSetInfo,
} from '@/src/lib/scanning/printingDisplay';
import {
  CARD_LANGUAGE_OPTIONS,
  isLanguageUncertain,
  normalizeLanguage,
  QUICK_PICK_CARD_LANGUAGES,
} from '@/src/lib/scanning/language';
import type {StorageLocation} from '@/src/types/domain';

interface SingleCardReviewViewProps {
  queue: ScanQueueItem[];
  activeIndex: number;
  confirmedCount: number;
  categories: string[];
  rarityOptions: string[];
  storageLocations: StorageLocation[];
  defaultLocationId: string;
  currency: SupportedCurrency;
  currencyCtx?: OrgCurrencyContext;
  referenceImageUrl?: string | null;
  onSelectIndex: (index: number) => void;
  onUpdateRow: (id: string, updater: (row: ScanQueueItem) => ScanQueueItem) => void;
  onSelectFinish: (id: string, finish: NormalizedFinish) => void;
  onConfirmAndNext: (id: string) => void;
  onSkipAndNext: (id: string) => void;
  onDeleteRow: (id: string) => void;
  onOpenLightbox: (target: LightboxImageTarget) => void;
}

const CONDITIONS = ['NM', 'LP', 'MP', 'HP', 'DMG'] as const;

export function SingleCardReviewView({
  queue,
  activeIndex,
  confirmedCount,
  categories,
  rarityOptions,
  storageLocations,
  defaultLocationId,
  currency,
  currencyCtx,
  referenceImageUrl,
  onSelectIndex,
  onUpdateRow,
  onSelectFinish,
  onConfirmAndNext,
  onSkipAndNext,
  onDeleteRow,
  onOpenLightbox,
}: SingleCardReviewViewProps) {
  const [rotation, setRotation] = useState(0);
  const [showReference, setShowReference] = useState(false);

  const safeIdx = Math.min(Math.max(0, activeIndex), Math.max(0, queue.length - 1));
  const row = queue[safeIdx];

  if (!row) {
    return null;
  }

  const total = queue.length;
  const progressPct = total > 0 ? Math.round(((safeIdx + 1) / total) * 100) : 0;
  const imageSrc =
    row.cropPreviews.find((c) => c.region === 'full')?.dataUrl ??
    row.cropPreviews.find((c) => c.region !== 'composite')?.dataUrl ??
    row.cropPreviews[0]?.dataUrl ??
    null;
  const confPct = Math.round(row.result.confidence * 100);
  const effectiveCtx = currencyCtx ?? getOrgCurrencyContext({currency});
  const hasMarketPrice =
    typeof row.result.marketPrice === 'number' && row.result.marketPrice > 0;
  const convertedMarketPrice = hasMarketPrice
    ? (convertAmount(
        row.result.marketPrice,
        'USD',
        currency,
        effectiveCtx.fxRates,
        effectiveCtx.fxBufferPct,
      ) ?? row.result.marketPrice)
    : null;
  const marketText =
    convertedMarketPrice !== null ? formatMoney(convertedMarketPrice, currency) : null;

  const warningReasons: string[] = [];
  if (row.result.imageQuality && row.result.imageQuality !== 'good') {
    warningReasons.push(`${row.result.imageQuality} photo — double-check details`);
  }
  if (row.result.needsFinishReview || row.result.finish === 'unknown') {
    warningReasons.push('Double-check foil finish');
  }
  if (isLanguageUncertain(row.result.language, row.result.languageConfidence)) {
    warningReasons.push('Language unclear — double-check card text before confirming');
  }
  if (!hasMarketPrice) {
    warningReasons.push('Needs Price');
  }

  const gameOptions: PortalSelectOption[] = categories.map((c) => ({
    value: c,
    label: c,
  }));

  const raritySelectOptions: PortalSelectOption[] = Array.from(
    new Set([...rarityOptions, ...(row.result.rarity ? [row.result.rarity] : [])]),
  ).map((r) => ({value: r, label: r}));

  const locationOptions: PortalSelectOption[] = [
    {value: '', label: 'Session Default'},
    ...storageLocations.map((loc) => ({
      value: loc.id,
      label: `${loc.name} (${loc.prefix})`,
    })),
  ];

  const resolvedSet = resolveReadableSetInfo({
    game: row.result.game,
    setCode: row.result.setCode,
    setName: row.result.setName,
    collectorNumber: row.result.collectorNumber,
    year: row.result.year,
  });

  const rawCandidates = row.result.candidatePrintings ?? [];
  const {filteredCandidates} = autoResolveUniqueCandidateByCollectorNumber({
    game: row.result.game,
    candidates: rawCandidates,
    collectorNumber: row.result.collectorNumber,
    setCode: row.result.setCode,
    setName: row.result.setName,
    cardName: row.result.cardName,
    year: row.result.year,
  });
  const confirmOptions: PortalSelectOption[] =
    rawCandidates.length > 0
      ? filteredCandidates.map((c, idx) =>
          formatConfirmPrintingOption({
            candidate: c,
            index: idx,
            allCandidates: filteredCandidates,
            game: row.result.game,
            ocrCollectorNumber: row.result.collectorNumber,
            ocrFinish: row.result.finish,
          }),
        )
      : [];

  const handleCardFieldKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.currentTarget.blur();
      onSelectIndex(Math.min(total - 1, safeIdx + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.currentTarget.blur();
      onSelectIndex(Math.max(0, safeIdx - 1));
    }
  };

  const availableFinishes =
    row.result.allowedFinishes.length > 0
      ? row.result.allowedFinishes
      : (['normal', 'holo'] as NormalizedFinish[]);

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden">
      {/* Top Progress Bar */}
      <div className="border-b border-slate-200 px-5 py-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-semibold text-slate-900 tabular-nums">
            <span>
              Card {safeIdx + 1} of {total}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="text-emerald-700">{confirmedCount} Confirmed</span>
          </div>
          <span className="text-slate-500">
            Use <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-700">←</kbd>{' '}
            <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-700">→</kbd> to step,{' '}
            <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-700">C</kbd> to confirm
          </span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-emerald-600 motion-safe:transition-all motion-safe:duration-200"
            style={{width: `${progressPct}%`}}
          />
        </div>
      </div>

      {/* 50 / 50 Split Body */}
      <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {/* Left Half: Scanned Photo + Zoom / Reference / Rotate */}
        <div className="p-5 sm:p-6 flex flex-col justify-between gap-4 bg-slate-50/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">
              Scanned Card Photo
            </span>
            <div className="flex items-center gap-2">
              {referenceImageUrl && (
                <button
                  type="button"
                  onClick={() => setShowReference((v) => !v)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-semibold motion-safe:transition-colors ${
                    showReference
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span>{showReference ? 'Hide Catalog Ref' : 'Compare Catalog Ref'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                aria-label="Rotate card photo 90 degrees"
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors"
              >
                <RotateCw className="h-3.5 w-3.5" />
                <span>Rotate</span>
              </button>
            </div>
          </div>

          <div
            className={`grid gap-4 flex-1 items-center ${
              showReference && referenceImageUrl ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white p-4 min-h-[300px] sm:min-h-[380px]">
              {imageSrc ? (
                <button
                  type="button"
                  onClick={() =>
                    onOpenLightbox({
                      src: imageSrc,
                      title: row.result.cardName,
                      subtitle: `${row.result.setName ?? 'Unknown Set'} · #${row.result.collectorNumber || '—'}`,
                    })
                  }
                  className="group relative flex items-center justify-center rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  title="Click to zoom"
                >
                  <img
                    src={imageSrc}
                    alt={row.result.cardName}
                    style={{transform: `rotate(${rotation}deg)`}}
                    className="max-h-[340px] w-auto rounded-xl object-contain shadow-sm motion-safe:transition-transform motion-safe:duration-200"
                  />
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-slate-900/75 px-2.5 py-1 text-[11px] font-semibold text-white opacity-0 group-hover:opacity-100 motion-safe:transition-opacity">
                    <ZoomIn className="h-3 w-3" />
                    <span>Zoom</span>
                  </span>
                </button>
              ) : (
                <div className="flex flex-col items-center justify-center text-center text-slate-400 space-y-2">
                  <ImageIcon className="h-10 w-10" />
                  <span className="text-xs">No image preview available</span>
                </div>
              )}
            </div>

            {showReference && referenceImageUrl && (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-4 min-h-[300px] sm:min-h-[380px]">
                <img
                  src={referenceImageUrl}
                  alt={`Catalog reference for ${row.result.cardName}`}
                  className="max-h-[320px] w-auto rounded-xl object-contain"
                />
                <span className="mt-2 text-[11px] font-semibold text-slate-500">
                  Official Catalog Reference
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Right Half: Edit Details Form */}
        <div className="p-5 sm:p-6 space-y-4">
          {/* AI Confidence + Warning Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold tabular-nums ${
                confPct >= 80
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              <span>Match Confidence: {confPct}%</span>
            </span>

            {warningReasons.length > 0 && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{warningReasons.join(' · ')}</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Card Name
              </label>
              <input
                type="text"
                value={row.result.cardName}
                onKeyDown={handleCardFieldKeyDown}
                onChange={(e) =>
                  onUpdateRow(row.id, (cur) => ({
                    ...cur,
                    result: {...cur.result, cardName: e.target.value},
                  }))
                }
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Game</label>
              <PortalSelect
                value={row.result.game}
                options={gameOptions}
                ariaLabel="Card game"
                onChange={(val) =>
                  onUpdateRow(row.id, (cur) => ({
                    ...cur,
                    result: {...cur.result, game: val},
                  }))
                }
                className="w-full min-h-[42px]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Rarity</label>
              <PortalSelect
                value={row.result.rarity ?? ''}
                options={
                  raritySelectOptions.length > 0
                    ? raritySelectOptions
                    : [{value: '', label: 'Common'}]
                }
                ariaLabel="Card rarity"
                placeholder="Select rarity"
                onChange={(val) =>
                  onUpdateRow(row.id, (cur) => ({
                    ...cur,
                    result: {...cur.result, rarity: val || null},
                  }))
                }
                className="w-full min-h-[42px]"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1">
                <span>Set</span>
                {resolvedSet.iconUrl && (
                  <img
                    src={resolvedSet.iconUrl}
                    alt=""
                    className="h-4 w-4 shrink-0 object-contain"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                )}
                {resolvedSet.isResolved && (
                  <span className="font-normal text-slate-500">
                    ({resolvedSet.setName}
                    {resolvedSet.setCode ? ` · ${resolvedSet.setCode}` : ''})
                  </span>
                )}
              </label>
              <input
                type="text"
                value={row.result.setName ?? ''}
                onKeyDown={handleCardFieldKeyDown}
                onChange={(e) =>
                  onUpdateRow(row.id, (cur) => ({
                    ...cur,
                    result: {...cur.result, setName: e.target.value || null},
                  }))
                }
                placeholder="Set name"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              {confirmOptions.length > 0 && (
                <div className="mt-1.5">
                  <PortalSelect
                    value=""
                    options={confirmOptions}
                    menuMinWidth={300}
                    ariaLabel={`Confirm printing for ${row.result.cardName}`}
                    placeholder="Confirm printing..."
                    onChange={(idxStr) => {
                      const chosen = filteredCandidates[Number(idxStr)];
                      if (!chosen) return;
                      const chosenSet = resolveReadableSetInfo({
                        game: row.result.game,
                        setCode: chosen.setCode,
                        setName: chosen.setName,
                        collectorNumber: chosen.collectorNumber,
                        year: chosen.year,
                      });
                      const mappedFinish = NORMALIZED_FINISH_OPTIONS.includes(
                        chosen.finish as NormalizedFinish,
                      )
                        ? (chosen.finish as NormalizedFinish)
                        : row.result.finish;
                      onUpdateRow(row.id, (cur) => ({
                        ...cur,
                        result: {
                          ...cur.result,
                          cardName: chosen.cardName || cur.result.cardName,
                          setCode: chosenSet.setCode || chosen.setCode || null,
                          setName: chosenSet.setName || chosen.setName || cur.result.setName,
                          collectorNumber: chosen.collectorNumber || cur.result.collectorNumber,
                          rarity: chosen.rarity ?? cur.result.rarity,
                          finish: mappedFinish,
                          marketPrice: chosen.marketPrice ?? cur.result.marketPrice,
                          needsFinishReview: false,
                          candidatePrintings: [],
                          diagnosticReason: '',
                        },
                      }));
                    }}
                    className="w-full min-h-[40px]"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Collector #
                </label>
                <input
                  type="text"
                  value={row.result.collectorNumber ?? ''}
                  onKeyDown={handleCardFieldKeyDown}
                  onChange={(e) =>
                    onUpdateRow(row.id, (cur) => ({
                      ...cur,
                      result: {...cur.result, collectorNumber: e.target.value || null},
                    }))
                  }
                  placeholder="e.g. 161/131"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Year</label>
                <CommitNumberInput
                  integer
                  min={1990}
                  value={row.result.year ?? new Date().getFullYear()}
                  onCommit={(nextYear) =>
                    onUpdateRow(row.id, (cur) => ({
                      ...cur,
                      result: {...cur.result, year: nextYear},
                    }))
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* One-tap Finish Pills */}
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-1.5">
              Finish
              {row.result.needsFinishReview && (
                <span className="ml-2 text-amber-700 font-semibold">· Needs Review</span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {availableFinishes.map((fin) => {
                const active = row.result.finish === fin;
                return (
                  <button
                    key={fin}
                    type="button"
                    onClick={() => onSelectFinish(row.id, fin)}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-semibold motion-safe:transition-colors ${
                      active
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40'
                    }`}
                  >
                    {fin !== 'normal' && <Sparkles className="h-3 w-3" />}
                    <span>{FINISH_LABELS[fin]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Condition Pills */}
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-1.5">Condition</div>
            <div className="flex flex-wrap gap-1.5">
              {CONDITIONS.map((cond) => {
                const active = row.result.conditionEstimate === cond;
                return (
                  <button
                    key={cond}
                    type="button"
                    onClick={() =>
                      onUpdateRow(row.id, (cur) => ({
                        ...cur,
                        result: {...cur.result, conditionEstimate: cond},
                      }))
                    }
                    className={`min-h-[38px] min-w-[48px] rounded-full border px-3 py-1 text-xs font-semibold motion-safe:transition-colors ${
                      active
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {cond}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Language Quick Pills + Dropdown */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Language
                {isLanguageUncertain(row.result.language, row.result.languageConfidence) && (
                  <span className="ml-2 text-amber-700 font-semibold">· Uncertain</span>
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_PICK_CARD_LANGUAGES.map((langCode) => {
                const active = normalizeLanguage(row.result.language) === langCode;
                return (
                  <button
                    key={langCode}
                    type="button"
                    onClick={() =>
                      onUpdateRow(row.id, (cur) => ({
                        ...cur,
                        result: {
                          ...cur.result,
                          language: langCode,
                          languageConfidence: 100,
                        },
                      }))
                    }
                    className={`min-h-[38px] min-w-[44px] rounded-full border px-3 py-1 text-xs font-semibold motion-safe:transition-colors ${
                      active
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40'
                    }`}
                  >
                    {langCode}
                  </button>
                );
              })}
              <div className="min-w-[170px] flex-1">
                <PortalSelect
                  value={normalizeLanguage(row.result.language)}
                  options={CARD_LANGUAGE_OPTIONS}
                  ariaLabel="Card language"
                  onChange={(val) =>
                    onUpdateRow(row.id, (cur) => ({
                      ...cur,
                      result: {
                        ...cur.result,
                        language: val,
                        languageConfidence: 100,
                      },
                    }))
                  }
                  className="w-full min-h-[38px]"
                />
              </div>
            </div>
          </div>

          {/* Market Reference + Listing Price + Destination Box */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2.5">
              <div className="text-[11px] font-semibold text-slate-500">Est. Market Price</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                {marketText ?? '—'}
              </div>
              <div
                className="text-[11px] text-slate-500"
                title={
                  row.scanMeta?.catalogMatched
                    ? 'TCGCSV · Updated today'
                    : 'Cache · Scan estimate'
                }
              >
                {row.scanMeta?.catalogMatched ? 'TCGCSV · Updated today' : 'Scan estimate'}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Listing Price
              </label>
              <CommitNumberInput
                min={0}
                step={0.01}
                value={
                  typeof row.listPrice === 'number'
                    ? row.listPrice
                    : row.result.marketPrice ?? 0
                }
                onCommit={(nextPrice) =>
                  onUpdateRow(row.id, (cur) => ({
                    ...cur,
                    listPrice: nextPrice > 0 ? nextPrice : null,
                  }))
                }
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm tabular-nums font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Destination Box
              </label>
              <PortalSelect
                value={row.destinationLocationId ?? ''}
                options={locationOptions}
                ariaLabel="Destination box"
                placeholder={
                  storageLocations.find((l) => l.id === defaultLocationId)?.name ?? 'Auto Box'
                }
                onChange={(val) =>
                  onUpdateRow(row.id, (cur) => ({
                    ...cur,
                    destinationLocationId: val || null,
                  }))
                }
                className="w-full min-h-[42px]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={safeIdx <= 0}
            onClick={() => onSelectIndex(safeIdx - 1)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Previous</span>
          </button>
          <button
            type="button"
            onClick={() => onDeleteRow(row.id)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 hover:border-red-200 whitespace-nowrap"
          >
            <Trash2 className="h-4 w-4" />
            <span>Delete Scan</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="hidden md:inline-block text-[11px] font-medium text-slate-500 mr-1">
            Enter / ↓ Next · ↑ Prev · C Confirm
          </span>
          <button
            type="button"
            onClick={() => onSkipAndNext(row.id)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <SkipForward className="h-4 w-4" />
            <span>Skip / Review Later</span>
          </button>
          <button
            type="button"
            onClick={() => onConfirmAndNext(row.id)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Check className="h-4 w-4" />
            <span>Confirm &amp; Next</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

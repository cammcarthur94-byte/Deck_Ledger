import {
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  ListChecks,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {MarketplaceLogo} from '@/src/components/ui/MarketplaceLogo';
import {
  computePriceRuleSandbox,
  computeRoiPlayground,
  INITIAL_PICK_ITEMS,
  PLAYGROUND_MARKETPLACES,
  SANDBOX_CARDS,
  SANDBOX_CHANNELS,
  SCAN_DEMO_CARDS,
  sortPickListWalkOrder,
  type AvgCardValueTier,
  type MarketplaceId,
  type PlaygroundCurrency,
  type PlaygroundTimeframe,
  type SandboxChannel,
  type ScanDemoCard,
} from '@/src/lib/landing/playground';
import type {PlanTier} from '@/src/types/domain';

type PlaygroundTabId = 'roi' | 'pricing' | 'scan' | 'picklist';

const PLAYGROUND_TABS: Array<{
  id: PlaygroundTabId;
  label: string;
  icon: typeof TrendingUp;
}> = [
  {id: 'roi', label: 'ROI Estimator', icon: TrendingUp},
  {id: 'pricing', label: 'Price Rules', icon: SlidersHorizontal},
  {id: 'scan', label: 'Live Scan', icon: Camera},
  {id: 'picklist', label: 'Pick List', icon: ListChecks},
];

const SCAN_STAGES = [
  'Reading card zone',
  'Matching catalog cache',
  'Locking valid finishes',
  'Applying Price Rule & Bin',
] as const;

interface InteractivePlaygroundProps {
  onStartSaving: (planTier?: PlanTier) => void;
}

function useAnimatedNumber(target: number, durationMs = 260): number {
  const [display, setDisplay] = useState(target);
  const currentRef = useRef(target);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || currentRef.current === target) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const startVal = currentRef.current;
    const diff = target - startVal;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = Math.round(startVal + diff * eased);
      currentRef.current = next;
      setDisplay(next);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [target, durationMs]);

  return display;
}

interface QueuedScanRow {
  instanceId: string;
  card: ScanDemoCard;
  binSlot: string;
}

export function InteractivePlayground({onStartSaving}: InteractivePlaygroundProps) {
  const [activeTab, setActiveTab] = useState<PlaygroundTabId>('roi');
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // --- Tab 1: ROI Estimator state ---
  const [cardsPerMonth, setCardsPerMonth] = useState<number>(1800);
  const [selectedChannels, setSelectedChannels] = useState<MarketplaceId[]>([
    'shopify',
    'ebay',
    'tcgplayer',
  ]);
  const [avgCardValue, setAvgCardValue] = useState<AvgCardValueTier>(15);
  const [currency, setCurrency] = useState<PlaygroundCurrency>('USD');
  const [timeframe, setTimeframe] = useState<PlaygroundTimeframe>('monthly');
  const [showAssumptions, setShowAssumptions] = useState<boolean>(false);

  const roi = useMemo(
    () =>
      computeRoiPlayground({
        cardsPerMonth,
        selectedChannels,
        avgCardValue,
        currency,
        timeframe,
      }),
    [cardsPerMonth, selectedChannels, avgCardValue, currency, timeframe],
  );

  const animatedHours = useAnimatedNumber(roi.hoursSaved);
  const animatedMargin = useAnimatedNumber(roi.protectedMargin);

  // --- Tab 2: Price Rules state ---
  const [selectedCardId, setSelectedCardId] = useState<string>(SANDBOX_CARDS[0].id);
  const [channelId, setChannelId] = useState<SandboxChannel['id']>('ebay');
  const [costBasisUsd, setCostBasisUsd] = useState<number>(SANDBOX_CARDS[0].defaultCostUsd);
  const [shippingCostUsd, setShippingCostUsd] = useState<number>(1.25);
  const [markdownPct, setMarkdownPct] = useState<number>(-20);
  const [floorGuardrailEnabled, setFloorGuardrailEnabled] = useState<boolean>(true);

  const selectedSandboxCard =
    SANDBOX_CARDS.find((c) => c.id === selectedCardId) ?? SANDBOX_CARDS[0];

  const sandboxResult = useMemo(
    () =>
      computePriceRuleSandbox({
        marketPriceUsd: selectedSandboxCard.marketPriceUsd,
        costBasisUsd,
        channelId,
        shippingCostUsd,
        markdownPct,
        floorGuardrailEnabled,
      }),
    [
      selectedSandboxCard.marketPriceUsd,
      costBasisUsd,
      channelId,
      shippingCostUsd,
      markdownPct,
      floorGuardrailEnabled,
    ],
  );

  // --- Tab 3: Live Scan state ---
  const [scanQueue, setScanQueue] = useState<QueuedScanRow[]>([
    {
      instanceId: 'init-1',
      card: SCAN_DEMO_CARDS[0],
      binSlot: 'A-#014',
    },
  ]);
  const [scanningCardId, setScanningCardId] = useState<string | null>(null);
  const [scanStageIdx, setScanStageIdx] = useState<number>(0);
  const scanTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      scanTimersRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  // --- Tab 4: Pick List state ---
  const [optimizePickPath, setOptimizePickPath] = useState<boolean>(false);
  const [pickedIds, setPickedIds] = useState<Record<string, boolean>>({});

  const displayedPickItems = useMemo(
    () =>
      optimizePickPath ? sortPickListWalkOrder(INITIAL_PICK_ITEMS) : INITIAL_PICK_ITEMS,
    [optimizePickPath],
  );
  const pickedCount = useMemo(
    () => INITIAL_PICK_ITEMS.filter((item) => Boolean(pickedIds[item.id])).length,
    [pickedIds],
  );
  const allPicked = pickedCount === INITIAL_PICK_ITEMS.length;

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % PLAYGROUND_TABS.length;
    else if (e.key === 'ArrowLeft')
      nextIdx = (idx - 1 + PLAYGROUND_TABS.length) % PLAYGROUND_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = PLAYGROUND_TABS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const nextTab = PLAYGROUND_TABS[nextIdx];
      setActiveTab(nextTab.id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  const toggleMarketplace = (id: MarketplaceId) => {
    setSelectedChannels((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((c) => c !== id);
      }
      return [...prev, id];
    });
  };

  const handleTriggerScanDemo = (card: ScanDemoCard) => {
    if (scanningCardId) return;
    scanTimersRef.current.forEach((id) => window.clearTimeout(id));
    scanTimersRef.current = [];

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setScanQueue((prev) => [
        {
          instanceId: `${card.id}-${Date.now()}`,
          card,
          binSlot: `A-#${String(14 + prev.length).padStart(3, '0')}`,
        },
        ...prev,
      ]);
      return;
    }

    setScanningCardId(card.id);
    setScanStageIdx(0);

    const t1 = window.setTimeout(() => setScanStageIdx(1), 150);
    const t2 = window.setTimeout(() => setScanStageIdx(2), 300);
    const t3 = window.setTimeout(() => setScanStageIdx(3), 450);
    const t4 = window.setTimeout(() => {
      setScanQueue((prev) => [
        {
          instanceId: `${card.id}-${Date.now()}`,
          card,
          binSlot: `A-#${String(14 + prev.length).padStart(3, '0')}`,
        },
        ...prev,
      ]);
      setScanningCardId(null);
      setScanStageIdx(0);
    }, 600);

    scanTimersRef.current = [t1, t2, t3, t4];
  };

  const handleResetScanDemo = () => {
    scanTimersRef.current.forEach((id) => window.clearTimeout(id));
    scanTimersRef.current = [];
    setScanningCardId(null);
    setScanStageIdx(0);
    setScanQueue([
      {
        instanceId: 'init-1',
        card: SCAN_DEMO_CARDS[0],
        binSlot: 'A-#014',
      },
    ]);
  };

  const totalBreakdownHours =
    roi.timeBreakdown.scanningHours +
    roi.timeBreakdown.repricingHours +
    roi.timeBreakdown.crossListingHours;
  const scanPct =
    totalBreakdownHours > 0
      ? Math.round((roi.timeBreakdown.scanningHours / totalBreakdownHours) * 100)
      : 34;
  const repricingPct =
    totalBreakdownHours > 0
      ? Math.round((roi.timeBreakdown.repricingHours / totalBreakdownHours) * 100)
      : 33;
  const crossListPct = Math.max(0, 100 - scanPct - repricingPct);

  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-8 shadow-[0_12px_36px_-12px_rgba(15,23,42,0.08)]">
      {/* Header + Segmented Tab Bar */}
      <div className="flex flex-col gap-5 pb-6 border-b border-slate-200">
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Try DeckLedger Live</span>
            </span>
            <h3 className="mt-3 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 leading-[1.15]">
              Test DeckLedger’s core workflows before you sign up.
            </h3>
          </div>
          <p className="max-w-[44ch] text-sm text-slate-600 leading-[1.55]">
            See how much time you save and how DeckLedger protects your margins.
          </p>
        </div>

        {/* Scrollable Accessible 4-Tab Bar */}
        <div
          role="tablist"
          aria-label="Interactive DeckLedger workflow playground"
          className="inline-flex w-full sm:w-auto items-center gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-slate-100/90 p-1.5"
        >
          {PLAYGROUND_TABS.map((tab, idx) => {
            const active = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={`playground-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`playground-panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-semibold motion-safe:transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? 'text-emerald-600' : 'text-slate-500'}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1: ROI Estimator */}
      {activeTab === 'roi' && (
        <div
          id="playground-panel-roi"
          role="tabpanel"
          aria-labelledby="playground-tab-roi"
          className="pt-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start animate-page-enter"
        >
          {/* Left Column: 2 Primary Controls */}
          <div className="lg:col-span-6 space-y-6">
            {/* Control 1: Volume Slider */}
            <div>
              <div className="flex items-center justify-between text-sm font-semibold text-slate-900 mb-2">
                <label htmlFor="calc-cards-slider">Cards listed per month</label>
                <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 tabular-nums text-emerald-700">
                  {cardsPerMonth.toLocaleString('en-US')} cards
                </span>
              </div>
              <input
                id="calc-cards-slider"
                type="range"
                min={100}
                max={15000}
                step={100}
                value={cardsPerMonth}
                onChange={(e) => setCardsPerMonth(Number(e.target.value))}
                className="h-2.5 w-full cursor-pointer appearance-none rounded-full bg-slate-200 accent-emerald-600"
              />
              <div className="mt-1 flex justify-between text-[11px] text-slate-500 tabular-nums">
                <span>100</span>
                <span>7,500</span>
                <span>15,000</span>
              </div>
            </div>

            {/* Control 2: Compact Inline Marketplace Pills */}
            <div>
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-sm font-semibold text-slate-900">
                  Sales channels ({selectedChannels.length} selected)
                </span>
                <span className="text-xs text-slate-500">Pick at least 1</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {PLAYGROUND_MARKETPLACES.map((mp) => {
                  const selected = selectedChannels.includes(mp.id);
                  return (
                    <button
                      key={mp.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleMarketplace(mp.id)}
                      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium whitespace-nowrap motion-safe:transition-colors ${
                        selected
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-600'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <MarketplaceLogo
                        platform={mp.id}
                        size="sm"
                        className="border-0 bg-transparent p-0"
                      />
                      <span>{mp.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Subtle Expandable Assumptions */}
            <div>
              <button
                type="button"
                aria-expanded={showAssumptions}
                onClick={() => setShowAssumptions((v) => !v)}
                className="text-xs font-semibold text-slate-500 underline decoration-slate-300 underline-offset-4 hover:text-slate-800"
              >
                {showAssumptions ? 'Hide assumptions' : 'Customize assumptions'}
              </button>

              {showAssumptions && (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <div>
                    <div className="text-xs font-semibold text-slate-700 mb-1.5">
                      Avg. Card Value
                    </div>
                    <div className="inline-flex w-full rounded-xl border border-slate-200 bg-slate-100 p-1">
                      {([5, 15, 40] as AvgCardValueTier[]).map((tier) => (
                        <button
                          key={tier}
                          type="button"
                          aria-pressed={avgCardValue === tier}
                          onClick={() => setAvgCardValue(tier)}
                          className={`flex-1 rounded-lg py-1 text-xs font-semibold tabular-nums motion-safe:transition-colors ${
                            avgCardValue === tier
                              ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {tier === 40 ? '$40+' : `$${tier}`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-semibold text-slate-700 mb-1.5">
                      Currency
                    </div>
                    <div className="inline-flex w-full rounded-xl border border-slate-200 bg-slate-100 p-1">
                      {(['USD', 'CAD', 'EUR'] as PlaygroundCurrency[]).map((cur) => (
                        <button
                          key={cur}
                          type="button"
                          aria-pressed={currency === cur}
                          onClick={() => setCurrency(cur)}
                          className={`flex-1 rounded-lg py-1 text-xs font-semibold motion-safe:transition-colors ${
                            currency === cur
                              ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {cur}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: One Unified Emerald-Tinted Summary Card */}
          <div className="lg:col-span-6 rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-5 sm:p-6 space-y-5">
            {/* Top Header + Monthly / Annual Pill */}
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-emerald-800">
                Estimated Impact
              </span>
              <div className="inline-flex rounded-full border border-emerald-200 bg-white p-0.5">
                {(['monthly', 'annual'] as PlaygroundTimeframe[]).map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    aria-pressed={timeframe === tf}
                    onClick={() => setTimeframe(tf)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold capitalize motion-safe:transition-colors ${
                      timeframe === tf
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            {/* Top Row: Side-by-Side Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                  <Clock className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Estimated Time Saved</span>
                </div>
                <div className="mt-1 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-3xl font-extrabold tabular-nums text-slate-900">
                  {animatedHours.toLocaleString('en-US')} hrs
                  <span className="text-sm font-semibold text-slate-500">
                    /{timeframe === 'annual' ? 'yr' : 'mo'}
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Protected Margin</span>
                </div>
                <div className="mt-1 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-3xl font-extrabold tabular-nums text-emerald-700">
                  {roi.currencySymbol}
                  {animatedMargin.toLocaleString('en-US')}
                  <span className="text-sm font-semibold text-slate-500">
                    /{timeframe === 'annual' ? 'yr' : 'mo'}
                  </span>
                </div>
              </div>
            </div>

            {/* Middle: Slim 3-Segment Time-Saved Bar + Footnote */}
            <div className="space-y-2 border-t border-emerald-200/70 pt-4">
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-white">
                <div
                  style={{width: `${scanPct}%`}}
                  className="bg-emerald-600 motion-safe:transition-all motion-safe:duration-300"
                />
                <div
                  style={{width: `${repricingPct}%`}}
                  className="bg-emerald-400 motion-safe:transition-all motion-safe:duration-300"
                />
                <div
                  style={{width: `${crossListPct}%`}}
                  className="bg-teal-600 motion-safe:transition-all motion-safe:duration-300"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 tabular-nums">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-600" />
                  Scan {roi.timeBreakdown.scanningHours}h
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  Reprice {roi.timeBreakdown.repricingHours}h
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-teal-600" />
                  Sync {roi.timeBreakdown.crossListingHours}h
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Estimated from ~2 min saved per card and 3% margin protection via floor guardrails.
              </p>
            </div>

            {/* Bottom: 1-Line Plan Callout + Primary CTA */}
            <div className="space-y-3 border-t border-emerald-200/70 pt-4">
              <div className="flex items-center justify-between text-xs sm:text-sm">
                <span className="font-semibold text-slate-800">
                  Fits {roi.recommendedPlan.name} (${roi.recommendedPlan.monthlyPriceUsd}/mo)
                </span>
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800 tabular-nums">
                  {roi.roiMultiple}× ROI
                </span>
              </div>

              <button
                type="button"
                onClick={() => onStartSaving(roi.recommendedLegacyTier)}
                className="w-full inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 motion-safe:transition-colors"
              >
                <span>Start 7-Day Free Trial</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Price Rules (Max 3 Controls + Unified Output Card) */}
      {activeTab === 'pricing' && (
        <div
          id="playground-panel-pricing"
          role="tabpanel"
          aria-labelledby="playground-tab-pricing"
          className="pt-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start animate-page-enter"
        >
          <div className="lg:col-span-6 space-y-5">
            {/* Control 1: Sample Card Picker */}
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                1. Sample Card
              </div>
              <div className="flex flex-wrap gap-2">
                {SANDBOX_CARDS.map((card) => {
                  const active = card.id === selectedCardId;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedCardId(card.id);
                        setCostBasisUsd(card.defaultCostUsd);
                      }}
                      className={`rounded-xl border px-3 py-2 text-left motion-safe:transition-colors ${
                        active
                          ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600'
                          : 'border-slate-200 bg-white hover:border-emerald-300'
                      }`}
                    >
                      <div className="text-xs font-bold text-slate-900">{card.title}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {card.game} · ${card.marketPriceUsd.toFixed(0)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Control 2: Channel, Cost Basis & Shipping */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="sandbox-channel-select"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Channel
                </label>
                <select
                  id="sandbox-channel-select"
                  value={channelId}
                  onChange={(e) => setChannelId(e.target.value as SandboxChannel['id'])}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                >
                  {SANDBOX_CHANNELS.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="sandbox-cost-input"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Cost Basis ($)
                </label>
                <input
                  id="sandbox-cost-input"
                  type="number"
                  min={0}
                  max={500}
                  step={0.5}
                  value={costBasisUsd}
                  onChange={(e) => setCostBasisUsd(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>

              <div>
                <div className="text-xs font-semibold text-slate-700 mb-1.5">Shipping</div>
                <div className="inline-flex w-full rounded-xl border border-slate-200 bg-slate-100 p-1">
                  <button
                    type="button"
                    aria-pressed={shippingCostUsd === 1.25}
                    onClick={() => setShippingCostUsd(1.25)}
                    className={`flex-1 rounded-lg py-1.5 text-[11px] font-semibold tabular-nums motion-safe:transition-colors ${
                      shippingCostUsd === 1.25
                        ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    $1.25
                  </button>
                  <button
                    type="button"
                    aria-pressed={shippingCostUsd === 5.5}
                    onClick={() => setShippingCostUsd(5.5)}
                    className={`flex-1 rounded-lg py-1.5 text-[11px] font-semibold tabular-nums motion-safe:transition-colors ${
                      shippingCostUsd === 5.5
                        ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    $5.50
                  </button>
                </div>
              </div>
            </div>

            {/* Control 3: Market Shift Slider + Floor Guardrail Toggle */}
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-sm font-semibold text-slate-900 mb-2">
                  <label htmlFor="sandbox-markdown-slider">
                    Market Shift / Aging Markdown
                  </label>
                  <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 tabular-nums text-emerald-700">
                    {markdownPct > 0 ? `+${markdownPct}%` : `${markdownPct}%`}
                  </span>
                </div>
                <input
                  id="sandbox-markdown-slider"
                  type="range"
                  min={-40}
                  max={20}
                  step={2}
                  value={markdownPct}
                  onChange={(e) => setMarkdownPct(Number(e.target.value))}
                  className="h-2.5 w-full cursor-pointer appearance-none rounded-full bg-slate-200 accent-emerald-600"
                />
                <div className="mt-1 flex justify-between text-[11px] text-slate-500 tabular-nums">
                  <span>-40%</span>
                  <span>0%</span>
                  <span>+20%</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3">
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    Floor Guardrail Protection
                  </div>
                  <div className="text-xs text-slate-600">
                    Lock at min 20% net margin &amp; min $2.00 profit.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={floorGuardrailEnabled}
                  aria-label="Toggle Floor Guardrail Protection"
                  onClick={() => setFloorGuardrailEnabled((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent motion-safe:transition-colors ${
                    floorGuardrailEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs motion-safe:transition-transform ${
                      floorGuardrailEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Unified Emerald-Tinted Output Card */}
          <div className="lg:col-span-6 rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-5 sm:p-6 space-y-4">
            {sandboxResult.guardrailTriggered ? (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-300 bg-white px-3.5 py-2.5 text-xs text-emerald-900">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                <span>
                  <span className="font-bold">Floor Guardrail Triggered:</span> Locked at{' '}
                  <span className="font-bold tabular-nums">
                    ${sandboxResult.protectedFloorPrice.toFixed(2)}
                  </span>{' '}
                  (blocked ${sandboxResult.rawTargetPrice.toFixed(2)} drop).
                </span>
              </div>
            ) : !floorGuardrailEnabled && sandboxResult.netProfit < 0 ? (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
                <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
                <span>
                  <span className="font-bold">Guardrail Off:</span> Selling below break-even cost.
                </span>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="text-xs font-semibold text-slate-600">Calculated List Price</div>
                <div className="mt-1 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-3xl font-extrabold tabular-nums text-slate-900">
                  ${sandboxResult.listPrice.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-600">Protected Floor</div>
                <div className="mt-1 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-3xl font-extrabold tabular-nums text-emerald-700">
                  ${sandboxResult.protectedFloorPrice.toFixed(2)}
                </div>
              </div>
            </div>

            <div className="space-y-2 border-t border-emerald-200/70 pt-4 text-xs tabular-nums">
              <div className="flex justify-between text-slate-700">
                <span>List Price</span>
                <span className="font-semibold">${sandboxResult.listPrice.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>− Channel Fees</span>
                <span>−${sandboxResult.channelFees.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>− Shipping &amp; Cost Basis</span>
                <span>
                  −${(sandboxResult.shippingCost + sandboxResult.costBasis).toFixed(2)}
                </span>
              </div>
              <div className="border-t border-emerald-200/70 pt-2 flex items-center justify-between">
                <span className="font-bold text-slate-900 text-sm">True Net Profit</span>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-base font-extrabold ${
                      sandboxResult.netProfit < 0
                        ? 'text-rose-600'
                        : sandboxResult.netMarginPct < 20
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                    }`}
                  >
                    ${sandboxResult.netProfit.toFixed(2)}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                      sandboxResult.netProfit < 0
                        ? 'bg-rose-100 text-rose-700'
                        : sandboxResult.netMarginPct < 20
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {sandboxResult.netMarginPct.toFixed(1)}%
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onStartSaving()}
              className="w-full inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 motion-safe:transition-colors"
            >
              <span>Start 7-Day Free Trial</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Tab 3: Live Scan */}
      {activeTab === 'scan' && (
        <div
          id="playground-panel-scan"
          role="tabpanel"
          aria-labelledby="playground-tab-scan"
          className="pt-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start animate-page-enter"
        >
          {/* Left: Clickable Card Stack */}
          <div className="lg:col-span-5 space-y-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Click a Card to Scan
            </div>

            <div className="grid grid-cols-2 gap-3">
              {SCAN_DEMO_CARDS.map((card) => {
                const isScanning = scanningCardId === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    disabled={Boolean(scanningCardId)}
                    onClick={() => handleTriggerScanDemo(card)}
                    className={`group relative overflow-hidden rounded-2xl border bg-gradient-to-br p-3.5 text-left shadow-xs motion-safe:transition-all hover:-translate-y-0.5 hover:shadow-md disabled:cursor-wait ${card.accentClass}`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wider opacity-85">
                      <span>{card.game}</span>
                      <span className="font-mono">{card.setCode}</span>
                    </div>
                    <div className="mt-2.5 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-sm font-bold leading-snug">
                      {card.title}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] opacity-80">
                      {card.collectorCode}
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-1 text-[11px]">
                      <span className="rounded-full bg-white/15 px-2 py-0.5 font-medium">
                        {card.rarity}
                      </span>
                      <span className="font-bold shrink-0">
                        {isScanning ? 'Scanning…' : 'Scan →'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {scanningCardId && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-emerald-900">
                  <span>{SCAN_STAGES[scanStageIdx]}…</span>
                  <span className="tabular-nums">{(scanStageIdx + 1) * 25}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-100">
                  <div
                    style={{width: `${(scanStageIdx + 1) * 25}%`}}
                    className="h-full bg-emerald-600 motion-safe:transition-all motion-safe:duration-150"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Right: Unified Output Card */}
          <div className="lg:col-span-7 rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">
                Scan Queue ({scanQueue.length})
              </span>
              <button
                type="button"
                onClick={handleResetScanDemo}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset</span>
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full min-w-[460px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3.5 py-2.5 font-semibold">Card</th>
                    <th className="px-3.5 py-2.5 font-semibold">Finish Lock</th>
                    <th className="px-3.5 py-2.5 font-semibold">Bin</th>
                    <th className="px-3.5 py-2.5 text-right font-semibold">Auto-Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scanQueue.map((row) => (
                    <tr key={row.instanceId} className="hover:bg-slate-50/70">
                      <td className="px-3.5 py-2.5">
                        <div className="font-semibold text-slate-900">{row.card.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {row.card.game} · {row.card.setCode} · {row.card.rarity}
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 whitespace-nowrap">
                          <Check className="h-3 w-3" />
                          <span>{row.card.lockedFinish}</span>
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 font-mono font-semibold text-slate-700 whitespace-nowrap">
                        {row.binSlot}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-bold tabular-nums text-slate-900 whitespace-nowrap">
                        ${row.card.priceUsd.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <button
              type="button"
              onClick={() => onStartSaving()}
              className="w-full inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 motion-safe:transition-colors"
            >
              <span>Start 7-Day Free Trial</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Tab 4: Pick List */}
      {activeTab === 'picklist' && (
        <div
          id="playground-panel-picklist"
          role="tabpanel"
          aria-labelledby="playground-tab-picklist"
          className="pt-6 space-y-5 animate-page-enter"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                aria-pressed={optimizePickPath}
                onClick={() => setOptimizePickPath((v) => !v)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold motion-safe:transition-colors ${
                  optimizePickPath
                    ? 'bg-emerald-600 text-white shadow-xs hover:bg-emerald-700'
                    : 'border border-emerald-600 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                }`}
              >
                <ListChecks className="h-4 w-4" />
                <span>
                  {optimizePickPath ? 'Walk Order Optimized' : 'Optimize Pick Path'}
                </span>
              </button>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold tabular-nums ${
                  optimizePickPath
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>
                  {optimizePickPath ? '~1m 25s walk order' : '~4m 10s random'}
                </span>
              </span>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-slate-700 tabular-nums">
                Picked {pickedCount} / {INITIAL_PICK_ITEMS.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  setPickedIds({});
                  setOptimizePickPath(false);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              style={{
                width: `${Math.round((pickedCount / INITIAL_PICK_ITEMS.length) * 100)}%`,
              }}
              className="h-full bg-emerald-600 motion-safe:transition-all motion-safe:duration-300"
            />
          </div>

          {allPicked && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs sm:text-sm text-emerald-900">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                <span>Order Batch Ready to Pack — all 6 singles pulled!</span>
              </div>
              <button
                type="button"
                onClick={() => onStartSaving()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <span>Start 7-Day Free Trial</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full min-w-[480px] border-collapse text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                  <th className="px-4 py-2.5 font-semibold w-10">Pick</th>
                  <th className="px-4 py-2.5 font-semibold">Bin / Slot</th>
                  <th className="px-4 py-2.5 font-semibold">Card</th>
                  <th className="px-4 py-2.5 font-semibold">Channel</th>
                  <th className="px-4 py-2.5 font-semibold">Order</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedPickItems.map((item) => {
                  const checked = Boolean(pickedIds[item.id]);
                  return (
                    <tr
                      key={item.id}
                      onClick={() =>
                        setPickedIds((prev) => ({...prev, [item.id]: !prev[item.id]}))
                      }
                      className={`cursor-pointer motion-safe:transition-colors ${
                        checked ? 'bg-emerald-50/40 text-slate-400' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`Mark ${item.cardTitle} in ${item.binSlot} as picked`}
                          onChange={() =>
                            setPickedIds((prev) => ({...prev, [item.id]: !prev[item.id]}))
                          }
                          onClick={(e) => e.stopPropagation()}
                          className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600 cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-lg border px-2 py-0.5 font-mono text-xs font-bold ${
                            checked
                              ? 'border-slate-200 bg-slate-50 text-slate-400'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          }`}
                        >
                          {item.binSlot}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`font-semibold ${checked ? 'line-through' : 'text-slate-900'}`}>
                          {item.cardTitle}
                        </span>
                        <span className="ml-2 text-xs text-slate-500">{item.game}</span>
                      </td>
                      <td className="px-4 py-2.5 text-xs font-medium text-slate-700 whitespace-nowrap">
                        {item.channel}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap">
                        {item.orderNumber}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

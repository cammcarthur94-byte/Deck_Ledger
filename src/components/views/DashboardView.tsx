import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Check,
  CheckCircle2,
  HandCoins,
  Info,
  Layers,
  PackageCheck,
  Plus,
  RotateCcw,
  ScanLine,
  Sparkles,
  Store,
  Tag,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {FEATURES} from '@/src/config/features';
import {MarketplaceLogo} from '@/src/components/ui/MarketplaceLogo';
import {PageHeaderCard} from '@/src/components/ui/PageHeaderCard';
import {useToast} from '@/src/components/ui/ToastProvider';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {NavigationPresetFilter} from '@/src/components/views/AnalyticsView';
import {
  convertAmount,
  DEFAULT_FX_RATES,
  formatMoney,
  getOrgCurrencyContext,
  resolveItemMarketPriceUsd,
  roundMoney,
} from '@/src/lib/currency';
import {
  computeActiveListingBatches,
  computeChannelHealth,
  computeDashboardKpis,
  computeGameSnapshot,
  computeGettingStartedSteps,
  computeMonthlyScanAllowance,
  computeTodayActionQueue,
  computeTrendSeries,
  findReadyToListItems,
  groupGameSnapshotWithOther,
  isValidStorageImageUrl,
  type ChecklistStep,
  type DashboardStockMode,
  type DashboardTimeframe,
  type DashboardTrendMetric,
} from '@/src/lib/dashboard/metrics';
import {
  findPriceDriftListings,
  type PriceDriftListingItem,
} from '@/src/lib/pricing/calculateListingPrice';
import type {
  InventoryItem,
  ListingBatch,
  NavViewId,
  SupportedCurrency,
  TenantWorkspace,
} from '@/src/types/domain';

interface DashboardViewProps {
  workspace: TenantWorkspace;
  onNavigate: (view: NavViewId, preset?: NavigationPresetFilter) => void;
  onOpenAddInventory: () => void;
  onOpenBulkListing?: (items: InventoryItem[]) => void;
  onSyncPriceDrift?: (drifted: PriceDriftListingItem[]) => Promise<void>;
  onRetryBatchFailedJobs?: (batch: ListingBatch) => Promise<void>;
  onAutoPriceAll?: () => Promise<number | void>;
}

interface ChecklistStorageState {
  dismissed: boolean;
  manualChecks: Partial<Record<ChecklistStep['id'], boolean>>;
}

function getChecklistStorageKey(orgId: string): string {
  return `deckledger_onboarding_${orgId}_v1`;
}

function readChecklistState(orgId: string): ChecklistStorageState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {dismissed: false, manualChecks: {}};
  }
  try {
    const raw = window.localStorage.getItem(getChecklistStorageKey(orgId));
    if (!raw) {
      return {dismissed: false, manualChecks: {}};
    }
    const parsed = JSON.parse(raw) as Partial<ChecklistStorageState>;
    return {
      dismissed: Boolean(parsed.dismissed),
      manualChecks: parsed.manualChecks ?? {},
    };
  } catch {
    return {dismissed: false, manualChecks: {}};
  }
}

function writeChecklistState(orgId: string, state: ChecklistStorageState): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(getChecklistStorageKey(orgId), JSON.stringify(state));
  } catch {
    // Ignore storage errors in restricted environments
  }
}

function TrendTooltip({
  active,
  payload,
  metric,
  currency,
}: {
  active?: boolean;
  payload?: Array<{value?: number; payload?: {fullDate?: string}}>;
  metric: DashboardTrendMetric;
  currency: SupportedCurrency;
}) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const value = Number(payload[0]?.value ?? 0);
  const fullDate = payload[0]?.payload?.fullDate ?? '';
  const metricLabel =
    metric === 'revenue'
      ? 'Revenue'
      : metric === 'net_profit'
        ? 'Net Profit'
        : 'Cards Added';

  const formattedValue =
    metric === 'cards_added'
      ? `${value.toLocaleString('en-US')} ${value === 1 ? 'card' : 'cards'}`
      : formatMoney(value, currency) ?? '—';

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-lg text-xs">
      {fullDate && <div className="font-semibold text-slate-900 mb-1">{fullDate}</div>}
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600">{metricLabel}</span>
        <span className="font-semibold tabular-nums text-slate-900">{formattedValue}</span>
      </div>
    </div>
  );
}

function getGetLiveDismissedKey(orgId: string): string {
  return `deckledger_get_live_dismissed_${orgId}_v1`;
}

function readGetLiveDismissed(orgId: string): boolean {
  if (typeof window === 'undefined' || !window.localStorage) {
    return false;
  }
  try {
    return window.localStorage.getItem(getGetLiveDismissedKey(orgId)) === '1';
  } catch {
    return false;
  }
}

function writeGetLiveDismissed(orgId: string, dismissed: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    if (dismissed) {
      window.localStorage.setItem(getGetLiveDismissedKey(orgId), '1');
    } else {
      window.localStorage.removeItem(getGetLiveDismissedKey(orgId));
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

export function DashboardView({
  workspace,
  onNavigate,
  onOpenAddInventory,
  onOpenBulkListing,
  onSyncPriceDrift,
  onRetryBatchFailedJobs,
  onAutoPriceAll,
}: DashboardViewProps) {
  const {pushToast} = useToast();
  const currency = getOrgCurrencyContext(workspace.organization).baseCurrency;
  const orgId = workspace.organization.id;

  const defaultTimeframe = useMemo<DashboardTimeframe>(() => {
    // Use 7D when the shop has less than 7 days of history so recent intake is visible.
    const timestamps: number[] = [];
    for (const item of workspace.inventoryItems) {
      const ts = new Date(item.created_at).getTime();
      if (Number.isFinite(ts)) timestamps.push(ts);
    }
    for (const order of workspace.orders) {
      const ts = new Date(order.ordered_at).getTime();
      if (Number.isFinite(ts)) timestamps.push(ts);
    }
    if (timestamps.length === 0) return '7d';
    const earliest = Math.min(...timestamps);
    return Date.now() - earliest < 7 * 86_400_000 ? '7d' : '30d';
  }, [workspace.inventoryItems, workspace.orders]);
  const [timeframe, setTimeframe] = useState<DashboardTimeframe>(defaultTimeframe);
  const [trendMetric, setTrendMetric] = useState<DashboardTrendMetric>(() => {
    const initial = computeTrendSeries(workspace, defaultTimeframe);
    return initial.totals.revenue === 0 && initial.totals.cards_added > 0
      ? 'cards_added'
      : 'revenue';
  });
  const [stockMode, setStockMode] = useState<DashboardStockMode>('value');
  const [checklistState, setChecklistState] = useState<ChecklistStorageState>(() =>
    readChecklistState(orgId),
  );
  const [getLiveDismissed, setGetLiveDismissed] = useState<boolean>(() =>
    readGetLiveDismissed(orgId),
  );
  const [checklistExpanded, setChecklistExpanded] = useState(false);
  const [brokenImageIds, setBrokenImageIds] = useState<Set<string>>(() => new Set());
  const [retryingBatchId, setRetryingBatchId] = useState<string | null>(null);
  const [recentSort, setRecentSort] = useState<{
    key: 'title' | 'set' | 'game' | 'condition' | 'slot' | 'qty' | 'price';
    dir: 'asc' | 'desc';
  }>({key: 'title', dir: 'asc'});
  const [recentPage, setRecentPage] = useState(1);
  const [syncingDrift, setSyncingDrift] = useState(false);
  const [autoPricing, setAutoPricing] = useState(false);

  useEffect(() => {
    setChecklistState(readChecklistState(orgId));
    setGetLiveDismissed(readGetLiveDismissed(orgId));
  }, [orgId]);

  const kpis = useMemo(() => computeDashboardKpis(workspace), [workspace]);
  const totalMarketValue = useMemo(() => {
    const ctx = getOrgCurrencyContext(workspace.organization);
    let marketTotal = 0;
    for (const item of workspace.inventoryItems) {
      if (item.status === 'archived') continue;
      const usd = resolveItemMarketPriceUsd(item);
      if (usd != null && usd > 0) {
        const converted = convertAmount(
          usd,
          'USD',
          currency,
          ctx.fxRates ?? DEFAULT_FX_RATES,
        );
        if (converted != null) marketTotal += converted * item.quantity;
      }
    }
    return roundMoney(marketTotal);
  }, [workspace.inventoryItems, workspace.organization, currency]);
  const recentInventoryItems = useMemo(() => {
    const getValue = (
      item: InventoryItem,
      key: 'title' | 'set' | 'game' | 'condition' | 'slot' | 'qty' | 'price',
    ): string | number => {
      switch (key) {
        case 'title':
          return item.title ?? '';
        case 'set':
          return [item.set_name, item.card_number].filter(Boolean).join(' · ');
        case 'game':
          return item.category ?? '';
        case 'condition':
          return item.condition ?? '';
        case 'slot':
          return item.location_slot || 'Unassigned';
        case 'qty':
          return item.quantity;
        case 'price':
          return item.list_price;
      }
    };
    return workspace.inventoryItems.slice(0, 6).sort((a, b) => {
      const av = getValue(a, recentSort.key);
      const bv = getValue(b, recentSort.key);
      const result =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv));
      return recentSort.dir === 'asc' ? result : -result;
    });
  }, [workspace.inventoryItems, recentSort]);
  const recentPageSize = 6;
  const recentTotalPages = Math.max(1, Math.ceil(recentInventoryItems.length / recentPageSize));
  const safeRecentPage = Math.min(recentPage, recentTotalPages);
  const pagedRecentInventory = recentInventoryItems.slice(
    (safeRecentPage - 1) * recentPageSize,
    safeRecentPage * recentPageSize,
  );
  const toggleRecentSort = (key: typeof recentSort.key) => {
    setRecentSort((prev) =>
      prev.key === key
        ? {key, dir: prev.dir === 'asc' ? 'desc' : 'asc'}
        : {key, dir: 'asc'},
    );
    setRecentPage(1);
  };
  const checklistSteps = useMemo(
    () => computeGettingStartedSteps(workspace, checklistState.manualChecks),
    [workspace, checklistState.manualChecks],
  );
  const completedStepsCount = checklistSteps.filter((s) => s.completed).length;
  const allStepsComplete = completedStepsCount === checklistSteps.length;
  const showChecklist = !checklistState.dismissed && !allStepsComplete;
  const checklistAutoCollapsed = showChecklist && completedStepsCount > 0 && !checklistExpanded;
  const showFullChecklist = showChecklist && !checklistAutoCollapsed;

  const trend = useMemo(
    () => computeTrendSeries(workspace, timeframe),
    [workspace, timeframe],
  );
  const gameSnapshot = useMemo(() => computeGameSnapshot(workspace), [workspace]);
  const groupedGameSnapshot = useMemo(
    () => groupGameSnapshotWithOther(gameSnapshot, 5),
    [gameSnapshot],
  );
  const actionQueue = useMemo(
    () =>
      computeTodayActionQueue(
        workspace,
        (amount) => formatMoney(amount, currency) ?? '—',
      ),
    [workspace, currency],
  );
  const scanAllowance = useMemo(
    () => computeMonthlyScanAllowance(workspace),
    [workspace],
  );
  const channelHealth = useMemo(() => computeChannelHealth(workspace), [workspace]);
  const activeBatches = useMemo(
    () => computeActiveListingBatches(workspace),
    [workspace],
  );
  const readyToListItems = useMemo(
    () => findReadyToListItems(workspace),
    [workspace],
  );
  const driftedListings = useMemo(
    () =>
      findPriceDriftListings({
        listings: workspace.marketplaceListings,
        inventoryItems: workspace.inventoryItems,
        rules: workspace.repricingRules,
        feeConfigs: workspace.platformFeeConfigs,
        currencyCtx: getOrgCurrencyContext(workspace.organization),
      }),
    [workspace],
  );

  const showGetLiveChecklist =
    kpis.totalCardEntries === 0 && kpis.activeListingsCount === 0 && !getLiveDismissed;

  const handleDismissGetLive = () => {
    setGetLiveDismissed(true);
    writeGetLiveDismissed(orgId, true);
  };

  const fullLocations = workspace.storageLocations.filter(
    (l) => l.last_sequence_num >= l.max_capacity,
  );

  const handleToggleChecklistStep = (step: ChecklistStep) => {
    if (step.autoCompleted) {
      return;
    }
    const next: ChecklistStorageState = {
      ...checklistState,
      manualChecks: {
        ...checklistState.manualChecks,
        [step.id]: !checklistState.manualChecks[step.id],
      },
    };
    setChecklistState(next);
    writeChecklistState(orgId, next);
  };

  const handleDismissChecklist = () => {
    const next: ChecklistStorageState = {
      ...checklistState,
      dismissed: true,
    };
    setChecklistState(next);
    writeChecklistState(orgId, next);
  };

  const timeframeIndex = timeframe === '7d' ? 0 : timeframe === '30d' ? 1 : 2;
  const metricIndex =
    trendMetric === 'revenue' ? 0 : trendMetric === 'net_profit' ? 1 : 2;

  const hasTrendData = trend.hasDataByMetric[trendMetric];
  const trendColor =
    trendMetric === 'revenue'
      ? '#059669'
      : trendMetric === 'net_profit'
        ? '#2563EB'
        : '#4F46E5';

  return (
    <div className="space-y-3.5">
      {/* 1. Page Header Card with Compact Secondary Shortcuts */}
      <PageHeaderCard className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">Dashboard</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Shop overview for <span className="font-semibold text-slate-700">{workspace.organization.name}</span>
          </p>
        </div>
        <nav aria-label="Quick actions" className="flex flex-wrap items-center gap-1.5 text-xs">
          {workspace.marketplaceConnections.length === 0 && (
            <button
              type="button"
              onClick={() => onNavigate('marketplaces')}
              className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:border-amber-300 hover:bg-amber-50/40 hover:text-amber-800 motion-safe:transition-colors"
            >
              <Store className="h-3.5 w-3.5 text-amber-600" />
              <span>Connect Store</span>
            </button>
          )}
          {FEATURES.buylistEnabled && (
            <button
              type="button"
              onClick={() => onNavigate('buylist')}
              className="inline-flex min-h-[44px] sm:min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-800 motion-safe:transition-colors"
            >
              <HandCoins className="h-3.5 w-3.5 text-emerald-600" />
              <span>Start Buylist</span>
            </button>
          )}
        </nav>
      </PageHeaderCard>

      {/* 2. Top 4 KPI Cards */}
      <section aria-label="Key shop metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Card 1: In-Stock Inventory */}
        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-3 hover:border-emerald-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <Boxes className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">In-Stock Inventory</span>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-emerald-600 motion-safe:transition-colors motion-safe:duration-150" />
          </div>

          <div className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900">
            {kpis.totalCopiesInStock.toLocaleString('en-US')}{' '}
            {kpis.totalCopiesInStock === 1 ? 'copy' : 'copies'}
          </div>

          <div className="mt-1 text-xs text-slate-500 tabular-nums leading-relaxed">
            {kpis.totalCardEntries.toLocaleString('en-US')}{' '}
            {kpis.totalCardEntries === 1 ? 'title' : 'titles'}
            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
            Est. Market {totalMarketValue > 0 ? formatMoney(totalMarketValue, currency) : '—'}
            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
            Retail (Priced) {kpis.totalRetailValue > 0 ? formatMoney(kpis.totalRetailValue, currency) : '—'}
          </div>
        </button>

        {/* Card 2: Open Orders to Pull */}
        <button
          type="button"
          onClick={() => onNavigate('orders', {ordersStatus: 'open'})}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-3 hover:border-emerald-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <PackageCheck className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">Open Orders to Pull</span>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-emerald-600 motion-safe:transition-colors motion-safe:duration-150" />
          </div>

          <div className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900">
            {kpis.openOrdersCount.toLocaleString('en-US')}
          </div>

          <div className="mt-1 text-xs text-slate-500 tabular-nums truncate">
            {formatMoney(kpis.openOrdersValue, currency)} to ship · Open pull sheet
          </div>
        </button>

        {/* Card 3: Live Storefront Listings */}
        <button
          type="button"
          onClick={() => onNavigate('listings')}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-3 hover:border-indigo-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                <Tag className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">Live Storefront Listings</span>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-indigo-600 motion-safe:transition-colors motion-safe:duration-150" />
          </div>

          <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-2xl font-bold tabular-nums text-slate-900">
              {kpis.activeListingsCount.toLocaleString('en-US')}
            </div>
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-indigo-700">
              {kpis.listedStockPct}% listed
            </span>
          </div>

          <div className="mt-1 text-xs text-slate-500 tabular-nums truncate">
            {kpis.listedCopiesCount.toLocaleString('en-US')} listed {kpis.listedCopiesCount === 1 ? 'copy' : 'copies'} · {kpis.connectedChannelsCount} {kpis.connectedChannelsCount === 1 ? 'channel' : 'channels'}
          </div>
        </button>

        {/* Card 4: Needs Review & Alerts */}
        <button
          type="button"
          onClick={() => onNavigate('action_center')}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-3 hover:border-amber-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                <AlertTriangle className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">Needs Review &amp; Alerts</span>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-amber-600 motion-safe:transition-colors motion-safe:duration-150" />
          </div>

          <div className="mt-2.5 text-2xl font-bold tabular-nums text-slate-900">
            {kpis.alertsTotal.toLocaleString('en-US')}
          </div>

          <div className="mt-1 text-xs text-slate-500 tabular-nums truncate">
            {kpis.needsReviewCount} review · {kpis.aging90dCount} aging 90d+
            {kpis.otherAlertsCount > 0 ? ` · ${kpis.otherAlertsCount} sync/price` : ''}
          </div>
        </button>
      </section>

      {/* 3. Today's Action Queue (promoted above charts) */}
      <section
        aria-label="Today's Action Queue"
        className="rounded-2xl border border-slate-200 bg-white overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Today&apos;s Action Queue</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {FEATURES.buylistEnabled
                ? 'Most urgent tasks across orders, pricing, syncs, and trade-ins.'
                : 'Most urgent tasks across orders, pricing, and syncs.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('action_center')}
            className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
          >
            <span>Open Action Center</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {actionQueue.length === 0 ? (
          <div className="flex items-center gap-3 px-5 py-4 text-sm text-slate-600">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
            </span>
            <span>All caught up! No urgent sync failures, missing prices, or open pull sheets.</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {actionQueue.map((item) => {
              const badgeStyle =
                item.severity === 'critical'
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : item.severity === 'warning'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : item.severity === 'action'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200';

              const rowUrgencyStyle =
                item.severity === 'critical'
                  ? 'border-l-4 border-l-red-500 bg-red-50/35 hover:bg-red-50/55'
                  : 'hover:bg-slate-50/70';

              return (
                <div
                  key={item.id}
                  className={`flex flex-col items-stretch gap-3 px-5 py-3 motion-safe:transition-colors motion-safe:duration-150 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between ${rowUrgencyStyle}`}
                >
                  <div className="w-full min-w-0 sm:flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeStyle}`}
                      >
                        {item.categoryLabel}
                      </span>
                      <span className="text-sm font-semibold text-slate-900">
                        {item.title}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{item.detail}</p>
                  </div>

                  <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">
                    <button
                      type="button"
                      disabled={item.actionType === 'sync_price_drift' && syncingDrift}
                      onClick={() => {
                        if (item.actionType === 'open_bulk_listing' && onOpenBulkListing && readyToListItems.length > 0) {
                          onOpenBulkListing(readyToListItems);
                          return;
                        }
                        if (item.actionType === 'sync_price_drift' && onSyncPriceDrift && driftedListings.length > 0) {
                          setSyncingDrift(true);
                          void onSyncPriceDrift(driftedListings)
                            .then(() =>
                              pushToast({
                                tone: 'success',
                                title: 'Rule prices synced',
                                description: `Queued ${driftedListings.length} ${driftedListings.length === 1 ? 'listing' : 'listings'} for marketplace sync.`,
                              }),
                            )
                            .catch((err) =>
                              pushToast({
                                tone: 'error',
                                title: 'Failed to sync rule prices',
                                description: err instanceof Error ? err.message : 'Please try again.',
                              }),
                            )
                            .finally(() => setSyncingDrift(false));
                          return;
                        }
                        onNavigate(item.targetView, item.preset);
                      }}
                      className={
                        item.id === 'missing-price'
                          ? 'inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-transparent bg-transparent px-2 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 motion-safe:transition-colors motion-safe:duration-150 sm:min-h-[38px] sm:flex-initial'
                          : 'inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/50 hover:text-emerald-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 motion-safe:transition-colors motion-safe:duration-150 sm:min-h-[38px] sm:flex-initial'
                      }
                    >
                      <span>
                        {item.actionType === 'sync_price_drift' && syncingDrift
                          ? 'Syncing...'
                          : item.ctaLabel}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    {item.id === 'missing-price' && onAutoPriceAll && (
                      <button
                        type="button"
                        disabled={autoPricing}
                        onClick={() => {
                          setAutoPricing(true);
                          void onAutoPriceAll()
                            .catch((err) =>
                              pushToast({
                                tone: 'error',
                                title: 'Failed to auto-price cards',
                                description: err instanceof Error ? err.message : 'Please try again.',
                              }),
                            )
                            .finally(() => setAutoPricing(false));
                        }}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 motion-safe:transition-colors motion-safe:duration-150 sm:min-h-[38px] sm:flex-initial"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>{autoPricing ? 'Auto-Pricing...' : 'Auto-Price All'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Smart Getting-Started Checklist (auto-collapses after the first completed step) */}
      {checklistAutoCollapsed && (
        <section
          aria-label="Shop setup checklist collapsed"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/40 px-4 py-2.5"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span className="font-semibold text-emerald-900">Getting Started</span>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-800">
              {completedStepsCount} of {checklistSteps.length} complete
            </span>
            <span className="text-slate-600">Keep going to get your shop live.</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setChecklistExpanded(true)}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-emerald-200 bg-white px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[34px]"
            >
              Show checklist
            </button>
            <button
              type="button"
              onClick={handleDismissChecklist}
              aria-label="Dismiss getting started checklist"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-emerald-100/60 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[34px] sm:min-w-[34px]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {showFullChecklist && (
        <section
          aria-label="Shop setup checklist"
          className="rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-white via-emerald-50/25 to-slate-50 p-5 shadow-xs"
        >
          <div className="flex flex-nowrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Getting Started</span>
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-800">
                  {completedStepsCount} of {checklistSteps.length} complete
                </span>
              </div>
              <h2 className="mt-1 text-base font-semibold text-slate-900">
                Finish setting up {workspace.organization.name}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Complete these four quick steps to start scanning, pricing, and selling across channels.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDismissChecklist}
              aria-label="Dismiss getting started checklist"
              className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 motion-safe:transition-colors motion-safe:duration-150"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3.5 h-2 w-full rounded-full bg-slate-200/80 overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-600 motion-safe:transition-all motion-safe:duration-300"
              style={{
                width: `${Math.round((completedStepsCount / checklistSteps.length) * 100)}%`,
              }}
            />
          </div>

          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {checklistSteps.map((step) => (
              <div
                key={step.id}
                className={`flex flex-col justify-between gap-3 rounded-xl border p-3.5 motion-safe:transition-colors motion-safe:duration-150 ${
                  step.completed
                    ? 'border-emerald-200 bg-emerald-50/50'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleToggleChecklistStep(step)}
                    disabled={step.autoCompleted}
                    aria-label={
                      step.completed
                        ? `${step.title} completed`
                        : `Mark ${step.title} as done`
                    }
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border motion-safe:transition-colors motion-safe:duration-150 ${
                      step.completed
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-300 bg-white hover:border-emerald-500'
                    }`}
                  >
                    {step.completed && <Check className="h-3.5 w-3.5" />}
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-sm font-semibold ${
                          step.completed ? 'text-emerald-950 line-through decoration-emerald-600/50' : 'text-slate-900'
                        }`}
                      >
                        {step.title}
                      </span>
                      {step.progressText && !step.completed && (
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">
                          {step.progressText}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      {step.description}
                    </p>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => onNavigate(step.targetView)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100/70 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
                  >
                    <span>{step.completed ? 'View' : step.actionLabel}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Channel Sync & Active Batch Health Strip */}
      <section
        aria-label="Channel health and active batches"
        className="rounded-2xl border border-slate-200 bg-white px-4 py-2.5 space-y-2"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 pb-0">
            <span className="mr-1 shrink-0 whitespace-nowrap text-xs font-semibold text-slate-600">Channel Health</span>
            {channelHealth.length === 0 ? (
              <button
                type="button"
                onClick={() => onNavigate('marketplaces')}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-600 hover:border-emerald-300 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:min-h-[34px]"
              >
                <span className="h-2 w-2 rounded-full bg-slate-400" aria-hidden="true" />
                <span>No channels configured · Connect</span>
              </button>
            ) : (
              channelHealth.map((ch) => {
                const dotColor =
                  ch.status === 'live'
                    ? 'bg-emerald-500'
                    : ch.status === 'attention'
                      ? 'bg-amber-500'
                      : 'bg-slate-400';
                const pillBorder =
                  ch.status === 'attention'
                    ? 'border-amber-200 bg-amber-50/70 text-amber-900 hover:border-amber-300'
                    : ch.status === 'live'
                      ? 'border-slate-200 bg-white text-slate-800 hover:border-emerald-300'
                      : 'border-slate-200 bg-slate-100/80 text-slate-500 hover:border-slate-300';

                return (
                  <button
                    key={ch.connectionId}
                    type="button"
                    onClick={() =>
                      onNavigate(ch.status === 'attention' ? 'action_center' : 'marketplaces')
                    }
                    title={
                      ch.status === 'attention'
                        ? `${ch.label}: ${ch.issueCount > 0 ? `${ch.issueCount} ${ch.issueCount === 1 ? 'update needs' : 'updates need'} attention` : 'Needs attention'}`
                        : ch.status === 'live'
                          ? `${ch.label}: Connected & live`
                          : `${ch.label}: Configured only — not yet authenticated or live`
                    }
                    className={`inline-flex min-h-[44px] max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 motion-safe:transition-colors sm:min-h-[34px] ${pillBorder}`}
                  >
                    <MarketplaceLogo platform={ch.platform} size="xs" />
                    <span>{ch.label}</span>
                    <span className={`h-2 w-2 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
                    {ch.issueCount > 0 && (
                      <span className="rounded-full bg-amber-200/80 px-1.5 py-0.2 text-[10px] font-semibold tabular-nums text-amber-900">
                        {ch.issueCount}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigate('marketplaces')}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 self-start whitespace-nowrap text-xs font-semibold text-emerald-700 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 sm:self-auto sm:min-h-[34px]"
          >
            <span>Manage Channels</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {activeBatches.map((batch) => {
          const total = Math.max(1, batch.total_jobs);
          const pct = Math.min(100, Math.round((batch.published_jobs / total) * 100));
          const hasFailed = batch.failed_jobs > 0 || batch.status === 'partial_failure';
          const isRetrying = retryingBatchId === batch.id;

          return (
            <div
              key={batch.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 truncate">
                    {batch.label || 'Listing Batch'}
                  </span>
                  <span className="tabular-nums text-slate-600">
                    {batch.published_jobs} / {batch.total_jobs} published · {batch.failed_jobs} failed
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full motion-safe:transition-all motion-safe:duration-300 ${
                      hasFailed ? 'bg-amber-500' : 'bg-emerald-600'
                    }`}
                    style={{width: `${pct}%`}}
                  />
                </div>
              </div>

              {hasFailed && onRetryBatchFailedJobs && (
                <button
                  type="button"
                  disabled={isRetrying}
                  onClick={() => {
                    setRetryingBatchId(batch.id);
                    void onRetryBatchFailedJobs(batch)
                      .then(() =>
                        pushToast({
                          tone: 'success',
                          title: 'Retrying failed listings',
                          description: `${batch.label || 'Listing batch'} queued for another sync attempt.`,
                        }),
                      )
                      .catch((err) =>
                        pushToast({
                          tone: 'error',
                          title: 'Failed to retry listings',
                          description: err instanceof Error ? err.message : 'Please try again.',
                        }),
                      )
                      .finally(() => setRetryingBatchId(null));
                  }}
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 whitespace-nowrap"
                >
                  <RotateCcw className={`h-3.5 w-3.5 ${isRetrying ? 'animate-spin' : ''}`} />
                  <span>{isRetrying ? 'Retrying...' : 'Retry Failed'}</span>
                </button>
              )}
            </div>
          );
        })}
      </section>

      {fullLocations.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50/70 px-5 py-3.5">
          <div className="flex items-center gap-3 text-sm text-amber-900">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              {fullLocations.map((l) => l.name).join(', ')} reached capacity. New cards will roll over automatically to{' '}
              <span className="font-semibold tabular-nums">
                {fullLocations[0].next_prefix || 'B'}-001
              </span>.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('locations')}
            className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-amber-900 hover:underline whitespace-nowrap"
          >
            <span>Manage Storage Boxes</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Dismissible Get Live Checklist (shown when liveListingsCount === 0) */}
      {showGetLiveChecklist && (
        <section
          aria-label="Get live checklist"
          className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 px-5 py-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
                <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                <span>Get Live Checklist</span>
              </span>
              <button
                type="button"
                onClick={() => onNavigate('action_center', {tab: 'cleanup'})}
                className="inline-flex items-center gap-1.5 font-medium text-slate-700 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 rounded"
              >
                <span
                  className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                    kpis.totalCardEntries > 0 && kpis.missingPriceCount === 0
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  {kpis.totalCardEntries > 0 && kpis.missingPriceCount === 0 && (
                    <Check className="h-2.5 w-2.5" />
                  )}
                </span>
                <span>Set prices for unpriced cards</span>
              </button>
              <span className="text-slate-300" aria-hidden="true">→</span>
              <button
                type="button"
                onClick={() => onNavigate('marketplaces')}
                className="inline-flex items-center gap-1.5 font-medium text-slate-700 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 rounded"
              >
                <span
                  className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                    kpis.connectedChannelsCount > 0
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  {kpis.connectedChannelsCount > 0 && <Check className="h-2.5 w-2.5" />}
                </span>
                <span>Connect a marketplace</span>
              </button>
              <span className="text-slate-300" aria-hidden="true">→</span>
              <button
                type="button"
                onClick={() => {
                  if (readyToListItems.length > 0 && onOpenBulkListing) {
                    onOpenBulkListing(readyToListItems);
                  } else {
                    onNavigate('inventory');
                  }
                }}
                className="inline-flex items-center gap-1.5 font-medium text-slate-700 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 rounded"
              >
                <span className="flex h-4 w-4 items-center justify-center rounded-full border border-slate-300 bg-white" />
                <span>Publish first listing batch</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleDismissGetLive}
              aria-label="Dismiss get live checklist"
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-400 hover:bg-emerald-100/60 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {/* 3. Full-Width Trend Chart */}
      <section className="space-y-3.5">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col justify-between gap-3.5">
          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-slate-900">
                {trendMetric === 'cards_added' ? 'Inventory Intake Trend' : 'Sales & Profit Trend'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {trendMetric === 'revenue' && (
                  <>Period revenue: <span className="font-semibold text-slate-800">{formatMoney(trend.totals.revenue, currency)}</span></>
                )}
                {trendMetric === 'net_profit' && (
                  <>Period net profit: <span className="font-semibold text-slate-800">{formatMoney(trend.totals.net_profit, currency)}</span></>
                )}
                {trendMetric === 'cards_added' && (
                  <>Cards added in period: <span className="font-semibold text-slate-800">{trend.totals.cards_added.toLocaleString('en-US')}</span></>
                )}
              </p>
            </div>

            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
              {/* Metric sliding segmented control */}
              <div
                role="tablist"
                aria-label="Trend metric"
                className="relative grid w-full grid-cols-3 rounded-xl bg-slate-100 p-1 sm:w-auto"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-lg bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
                  style={{transform: `translateX(${metricIndex * 100}%)`}}
                />
                {(
                  [
                    {id: 'revenue', label: 'Revenue'},
                    {id: 'net_profit', label: 'Net Profit'},
                    {id: 'cards_added', label: 'Cards Added'},
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={trendMetric === opt.id}
                    onClick={() => setTrendMetric(opt.id)}
                    className={`relative z-10 min-h-[44px] px-2.5 py-1 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors motion-safe:duration-150 sm:min-h-[32px] ${
                      trendMetric === opt.id ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Timeframe sliding segmented control */}
              <div
                role="tablist"
                aria-label="Trend timeframe"
                className="relative grid w-full grid-cols-3 rounded-xl bg-slate-100 p-1 sm:w-auto"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-lg bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
                  style={{transform: `translateX(${timeframeIndex * 100}%)`}}
                />
                {(
                  [
                    {id: '7d', label: '7D'},
                    {id: '30d', label: '30D'},
                    {id: '90d', label: '90D'},
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={timeframe === opt.id}
                    onClick={() => setTimeframe(opt.id)}
                    className={`relative z-10 min-h-[44px] px-2.5 py-1 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors motion-safe:duration-150 sm:min-h-[32px] ${
                      timeframe === opt.id ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {!hasTrendData ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl bg-slate-50/70 px-6 py-10 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
                <BarChart3 className="h-5 w-5" />
              </div>
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                {trendMetric === 'cards_added'
                  ? `No cards added in the last ${timeframe.toUpperCase()}`
                  : `No sales recorded in the last ${timeframe.toUpperCase()}`}
              </h3>
              <p className="mt-1 max-w-sm text-xs text-slate-500 leading-relaxed">
                {trendMetric === 'cards_added'
                  ? 'Scan singles with your camera or import a CSV to watch your daily intake grow.'
                  : 'Once your first orders come in, daily revenue and profit trends will appear here automatically.'}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                {readyToListItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigate('listings')}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
                  >
                    <Tag className="h-3.5 w-3.5" />
                    <span>
                      Publish {readyToListItems.length.toLocaleString('en-US')} Ready{' '}
                      {readyToListItems.length === 1 ? 'Card' : 'Cards'}
                    </span>
                  </button>
                )}
                {trendMetric !== 'cards_added' && (
                  <button
                    type="button"
                    onClick={() => setTrendMetric('cards_added')}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
                  >
                    <BarChart3 className="h-3.5 w-3.5 text-slate-500" />
                    <span>View Cards Added</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={trend.points}
                  margin={{top: 8, right: 12, left: 8, bottom: 2}}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    minTickGap={24}
                    tick={{fontSize: 11, fill: '#64748B'}}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    width={82}
                    tickFormatter={(v: number) =>
                      trendMetric === 'cards_added'
                        ? String(v)
                        : formatMoney(v, currency) ?? `$${v}`
                    }
                    tick={{fontSize: 11, fill: '#64748B'}}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{fill: 'rgba(241, 245, 249, 0.45)'}}
                    allowEscapeViewBox={{x: false, y: false}}
                    wrapperStyle={{zIndex: 40, maxWidth: 'calc(100vw - 2rem)'}}
                    content={<TrendTooltip metric={trendMetric} currency={currency} />}
                  />
                  <Bar
                    dataKey={trendMetric}
                    fill={trendColor}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Compact Full-Width Stock Snapshot Summary Strip (only shown when 2+ games have stock) */}
        {groupedGameSnapshot.length >= 2 && (
          <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                Stock by Game
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {groupedGameSnapshot.map((slice) => {
                  const pct = stockMode === 'value' ? slice.valuePct : slice.unitsPct;
                  const metricText =
                    stockMode === 'value'
                      ? formatMoney(slice.value, currency) ?? '—'
                      : `${slice.units.toLocaleString('en-US')} ${slice.units === 1 ? 'copy' : 'copies'}`;

                  return (
                    <button
                      key={slice.category}
                      type="button"
                      onClick={() =>
                        slice.category === 'Other'
                          ? onNavigate('inventory')
                          : onNavigate('inventory', {inventoryCategory: slice.category})
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50/70 px-2.5 py-1 text-xs hover:border-emerald-300 hover:bg-emerald-50/40 motion-safe:transition-colors"
                    >
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{backgroundColor: slice.color}}
                      />
                      <span className="font-medium text-slate-800">{slice.shortName}</span>
                      <span className="tabular-nums font-semibold text-slate-900">
                        {metricText}
                      </span>
                      <span className="tabular-nums text-slate-500">({pct}%)</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div
                role="tablist"
                aria-label="Stock snapshot metric"
                className="relative grid grid-cols-2 rounded-xl bg-slate-100 p-0.5"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-0.25rem)/2)] rounded-lg bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
                  style={{transform: `translateX(${stockMode === 'value' ? 0 : 100}%)`}}
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={stockMode === 'value'}
                  onClick={() => setStockMode('value')}
                  className={`relative z-10 min-h-[44px] sm:min-h-[30px] px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                    stockMode === 'value' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Retail Value
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={stockMode === 'units'}
                  onClick={() => setStockMode('units')}
                  className={`relative z-10 min-h-[44px] sm:min-h-[30px] px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                    stockMode === 'units' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Copy Count
                </button>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="inline-flex min-h-[44px] sm:min-h-[30px] items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
              >
                <span>Analytics</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 4. Full-Width Recent Inventory + Slim AI Scans Footer */}
      <section className="space-y-3.5">
        <div className="col-span-full rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Recent Inventory</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Latest singles tracked across your boxes and binders.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
              >
                <span>View All Inventory</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {workspace.inventoryItems.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
                  <Boxes className="h-5 w-5" />
                </div>
                <h3 className="mt-3 text-sm font-semibold text-slate-900">
                  No cards in inventory yet
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Scan a stack with your camera or add your first single manually.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={onOpenAddInventory}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Card</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('scanning')}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
                  >
                    <ScanLine className="h-3.5 w-3.5" />
                    <span>Scan Cards</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="divide-y divide-slate-200 md:hidden">
                  {pagedRecentInventory.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onNavigate('inventory')}
                      className="flex w-full items-start gap-3 p-3.5 text-left hover:bg-emerald-50/30 motion-safe:transition-colors"
                    >
                      <div className="flex h-[68px] w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                        {isValidStorageImageUrl(item.image_url) &&
                        !brokenImageIds.has(item.id) ? (
                          <img
                            src={item.image_url!}
                            alt={item.title}
                            className="h-full w-full object-cover"
                            loading="lazy"
                            onError={() =>
                              setBrokenImageIds((prev) => {
                                const next = new Set(prev);
                                next.add(item.id);
                                return next;
                              })
                            }
                          />
                        ) : (
                          <Layers className="h-4 w-4 text-slate-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 truncate text-sm font-semibold text-slate-900">
                            {item.title}
                          </div>
                          <div className="shrink-0 text-right text-sm font-semibold tabular-nums text-slate-900">
                            {item.list_price > 0 ? (
                              formatMoney(item.list_price, currency)
                            ) : (
                              <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                Unpriced
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                          {[item.set_name, item.card_number].filter(Boolean).length > 0 && (
                            <span className="truncate tabular-nums">
                              {[item.set_name, item.card_number].filter(Boolean).join(' · ')}
                            </span>
                          )}
                          <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-700">
                            {item.category}
                          </span>
                          <span className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-semibold text-slate-700">
                            {item.condition}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="truncate tabular-nums">
                            {item.location_slot || 'Unassigned'} · ×{item.quantity}
                          </span>
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            Open <ArrowRight className="h-3.5 w-3.5" />
                          </span>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <tr>
                      {([
                        ['Card', 'title', 'left'],
                        ['Set / #', 'set', 'left'],
                        ['Game', 'game', 'left'],
                        ['Condition', 'condition', 'left'],
                        ['Shelf Slot', 'slot', 'left'],
                        ['Qty', 'qty', 'right'],
                        ['List Price', 'price', 'right'],
                      ] as const).map(([label, key, align]) => (
                        <th
                          key={key}
                          className={`px-4 py-2.5 whitespace-nowrap ${
                            align === 'right' ? 'text-right' : 'text-left'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleRecentSort(key)}
                            className="inline-flex items-center gap-1 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                          >
                            {label}
                            {recentSort.key === key ? (
                              <span aria-hidden="true">
                                {recentSort.dir === 'asc' ? '↑' : '↓'}
                              </span>
                            ) : null}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedRecentInventory.map((item) => (
                      <tr
                        key={item.id}
                        tabIndex={0}
                        role="link"
                        aria-label={`Open ${item.title} in inventory`}
                        onClick={() => onNavigate('inventory')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onNavigate('inventory');
                          }
                        }}
                        className="cursor-pointer odd:bg-white even:bg-slate-50/40 hover:bg-emerald-50/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 motion-safe:transition-colors motion-safe:duration-150"
                      >
                        <td className="px-5 py-2.5">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="h-10 w-7 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100 flex items-center justify-center">
                              {isValidStorageImageUrl(item.image_url) &&
                              !brokenImageIds.has(item.id) ? (
                                <img
                                  src={item.image_url!}
                                  alt={item.title}
                                  className="h-full w-full object-cover"
                                  loading="lazy"
                                  onError={() =>
                                    setBrokenImageIds((prev) => {
                                      const next = new Set(prev);
                                      next.add(item.id);
                                      return next;
                                    })
                                  }
                                />
                              ) : (
                                <Layers className="h-3.5 w-3.5 text-slate-400" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 truncate">{item.title}</div>
                              <div className="text-xs text-slate-500 mt-0.5 tabular-nums truncate">
                                <span>{item.sku}</span>
                                {item.is_bulk && (
                                  <>
                                    <span className="mx-1.5" aria-hidden="true">·</span>
                                    <span>Bulk</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {[item.set_name, item.card_number].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-slate-600 whitespace-nowrap">
                          {item.category}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-medium text-slate-700 whitespace-nowrap">
                          {item.condition}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-xs font-medium text-slate-700 whitespace-nowrap">
                          {item.location_slot || 'Unassigned'}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-slate-900">
                          {item.quantity}
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums font-semibold text-slate-900">
                          {item.list_price > 0 ? (
                            formatMoney(item.list_price, currency)
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onNavigate('inventory', {inventoryStatus: 'unpriced'});
                              }}
                              className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 motion-safe:transition-colors"
                            >
                              Unpriced
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-2.5 text-xs text-slate-600">
                  <span className="tabular-nums">
                    Showing <strong>{pagedRecentInventory.length}</strong> of <strong>{recentInventoryItems.length}</strong>
                  </span>
                  {recentTotalPages > 1 && (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeRecentPage <= 1}
                        onClick={() => setRecentPage((p) => Math.max(1, p - 1))}
                        className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold disabled:opacity-40"
                      >
                        Prev
                      </button>
                      <span className="tabular-nums">{safeRecentPage} / {recentTotalPages}</span>
                      <button
                        type="button"
                        disabled={safeRecentPage >= recentTotalPages}
                        onClick={() => setRecentPage((p) => Math.min(recentTotalPages, p + 1))}
                        className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
        </div>

        {/* Slim AI Scans This Month Footer Card */}
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ScanLine className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
              <span className="text-xs font-semibold text-slate-900 truncate">
                AI Scans This Month
              </span>
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600 whitespace-nowrap">
                {scanAllowance.planLabel}
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="font-semibold tabular-nums text-slate-700 whitespace-nowrap">
                {scanAllowance.used.toLocaleString('en-US')} / {scanAllowance.limit.toLocaleString('en-US')}
              </span>
              <span className="hidden sm:inline text-[11px] text-slate-400">·</span>
              <span className="hidden sm:inline text-[11px] text-slate-500">
                Resets on the 1st of each month
              </span>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="font-semibold text-emerald-700 hover:underline whitespace-nowrap"
              >
                Manage Plan
              </button>
            </div>
          </div>

          <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full rounded-full motion-safe:transition-all motion-safe:duration-200 ${
                scanAllowance.status === 'critical'
                  ? 'bg-red-500'
                  : scanAllowance.status === 'warning'
                    ? 'bg-amber-500'
                    : 'bg-emerald-600'
              }`}
              style={{width: `${scanAllowance.percent}%`}}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

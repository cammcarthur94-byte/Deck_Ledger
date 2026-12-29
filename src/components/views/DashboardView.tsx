import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Check,
  CheckCircle2,
  ChevronRight,
  HandCoins,
  Info,
  Layers,
  PackageCheck,
  Plus,
  ScanLine,
  Sparkles,
  Store,
  Tag,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {FEATURES} from '@/src/config/features';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {NavigationPresetFilter} from '@/src/components/views/AnalyticsView';
import {formatMoney, getOrgCurrencyContext} from '@/src/lib/currency';
import {
  computeCardPipeline,
  computeDashboardKpis,
  computeGameSnapshot,
  computeGettingStartedSteps,
  computeMonthlyScanAllowance,
  computeTodayActionQueue,
  computeTrendSeries,
  groupGameSnapshotWithOther,
  type ChecklistStep,
  type DashboardStockMode,
  type DashboardTimeframe,
  type DashboardTrendMetric,
} from '@/src/lib/dashboard/metrics';
import {formatSlotCode} from '@/src/lib/formatters';
import type {NavViewId, SupportedCurrency, TenantWorkspace} from '@/src/types/domain';

interface DashboardViewProps {
  workspace: TenantWorkspace;
  onNavigate: (view: NavViewId, preset?: NavigationPresetFilter) => void;
  onOpenAddInventory: () => void;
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

function DonutTooltip({
  active,
  payload,
  mode,
  currency,
}: {
  active?: boolean;
  payload?: Array<{
    payload?: {
      category: string;
      value: number;
      units: number;
      valuePct: number;
      unitsPct: number;
      color: string;
    };
  }>;
  mode: DashboardStockMode;
  currency: SupportedCurrency;
}) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const slice = payload[0].payload;
  const pct = mode === 'value' ? slice.valuePct : slice.unitsPct;
  const displayValue =
    mode === 'value'
      ? formatMoney(slice.value, currency) ?? '—'
      : `${slice.units.toLocaleString('en-US')} ${slice.units === 1 ? 'copy' : 'copies'}`;

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-lg text-xs">
      <div className="flex items-center gap-2 font-semibold text-slate-900 mb-1">
        <span
          className="h-2.5 w-2.5 rounded-full shrink-0"
          style={{backgroundColor: slice.color}}
        />
        <span>{slice.category}</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600">{mode === 'value' ? 'Retail Value' : 'Copies'}</span>
        <span className="font-semibold tabular-nums text-slate-900">
          {displayValue} ({pct}%)
        </span>
      </div>
    </div>
  );
}

export function DashboardView({
  workspace,
  onNavigate,
  onOpenAddInventory,
}: DashboardViewProps) {
  const currency = getOrgCurrencyContext(workspace.organization).baseCurrency;
  const orgId = workspace.organization.id;

  const [timeframe, setTimeframe] = useState<DashboardTimeframe>('30d');
  const [trendMetric, setTrendMetric] = useState<DashboardTrendMetric>('revenue');
  const [stockMode, setStockMode] = useState<DashboardStockMode>('value');
  const [checklistState, setChecklistState] = useState<ChecklistStorageState>(() =>
    readChecklistState(orgId),
  );

  useEffect(() => {
    setChecklistState(readChecklistState(orgId));
  }, [orgId]);

  const kpis = useMemo(() => computeDashboardKpis(workspace), [workspace]);
  const checklistSteps = useMemo(
    () => computeGettingStartedSteps(workspace, checklistState.manualChecks),
    [workspace, checklistState.manualChecks],
  );
  const completedStepsCount = checklistSteps.filter((s) => s.completed).length;
  const allStepsComplete = completedStepsCount === checklistSteps.length;
  const showChecklist = !checklistState.dismissed && !allStepsComplete;

  const trend = useMemo(
    () => computeTrendSeries(workspace, timeframe),
    [workspace, timeframe],
  );
  const gameSnapshot = useMemo(() => computeGameSnapshot(workspace), [workspace]);
  const groupedGameSnapshot = useMemo(
    () => groupGameSnapshotWithOther(gameSnapshot, 5),
    [gameSnapshot],
  );
  const pipelineStages = useMemo(() => computeCardPipeline(workspace), [workspace]);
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
    <div className="space-y-5">
      {/* 1. Compact Inline Secondary Intake Shortcuts */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-slate-500">
          Shop overview for <span className="font-semibold text-slate-700">{workspace.organization.name}</span>
        </span>
        <nav aria-label="Quick actions" className="flex flex-wrap items-center gap-1.5">
          {FEATURES.buylistEnabled && (
            <button
              type="button"
              onClick={() => onNavigate('buylist')}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-800 motion-safe:transition-colors"
            >
              <HandCoins className="h-3.5 w-3.5 text-emerald-600" />
              <span>Start Buylist</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('inventory', {openImportCsv: true})}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/40 hover:text-indigo-800 motion-safe:transition-colors"
          >
            <Upload className="h-3.5 w-3.5 text-indigo-600" />
            <span>Import CSV</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('marketplaces')}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:border-amber-300 hover:bg-amber-50/40 hover:text-amber-800 motion-safe:transition-colors"
          >
            <Store className="h-3.5 w-3.5 text-amber-600" />
            <span>Connect Store</span>
          </button>
        </nav>
      </div>

      {/* Smart Getting-Started Checklist (hidden automatically once complete or dismissed) */}
      {showChecklist && (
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

      {/* 2. Upgraded Top 4 KPI Cards */}
      <section aria-label="Key shop metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Card 1: Inventory Retail Value */}
        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-5 hover:border-emerald-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <Boxes className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">Inventory Retail Value</span>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-emerald-600 motion-safe:transition-colors motion-safe:duration-150" />
          </div>

          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-2xl font-bold tabular-nums text-slate-900">
              {formatMoney(kpis.totalRetailValue, currency)}
            </div>
            {kpis.retailTrend30dPct !== null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-700">
                <TrendingUp className="h-3 w-3" />
                {kpis.retailTrend30dPct > 200
                  ? `+${formatMoney(kpis.retailAdded30dValue, currency)} (30d)`
                  : `+${kpis.retailTrend30dPct}% 30d`}
              </span>
            )}
          </div>

          <div className="mt-2 text-xs text-slate-600 tabular-nums">
            <span>Cost basis: {formatMoney(kpis.totalCostBasis, currency)}</span>
            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
            <span>
              Est. margin {kpis.estimatedMarginPct !== null ? `${kpis.estimatedMarginPct}%` : '—'}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {kpis.totalCardEntries.toLocaleString('en-US')} titles · {kpis.totalCopiesInStock.toLocaleString('en-US')} copies in stock
          </div>
        </button>

        {/* Card 2: Open Orders to Pull */}
        <button
          type="button"
          onClick={() => onNavigate('orders', {ordersStatus: 'open'})}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-5 hover:border-emerald-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <PackageCheck className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">Open Orders to Pull</span>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-emerald-600 motion-safe:transition-colors motion-safe:duration-150" />
          </div>

          <div className="mt-3 text-2xl font-bold tabular-nums text-slate-900">
            {kpis.openOrdersCount.toLocaleString('en-US')}
          </div>

          <div className="mt-2 text-xs text-slate-600 tabular-nums">
            <span>
              {kpis.openOrdersCount} {kpis.openOrdersCount === 1 ? 'order' : 'orders'}
            </span>
            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
            <span>{formatMoney(kpis.openOrdersValue, currency)} to ship</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {kpis.totalOrdersCount.toLocaleString('en-US')} total orders · Open pull sheet
          </div>
        </button>

        {/* Card 3: Live Storefront Listings */}
        <button
          type="button"
          onClick={() => onNavigate('listings')}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-5 hover:border-indigo-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                <Tag className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">Live Storefront Listings</span>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-indigo-600 motion-safe:transition-colors motion-safe:duration-150" />
          </div>

          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-2xl font-bold tabular-nums text-slate-900">
              {kpis.activeListingsCount.toLocaleString('en-US')}
            </div>
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-indigo-700">
              {kpis.listedStockPct}% of stock listed
            </span>
          </div>

          <div className="mt-2 text-xs text-slate-600 tabular-nums">
            <span>{kpis.listedCopiesCount.toLocaleString('en-US')} listed {kpis.listedCopiesCount === 1 ? 'copy' : 'copies'}</span>
            <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
            <span>{kpis.connectedChannelsCount} configured {kpis.connectedChannelsCount === 1 ? 'channel' : 'channels'}</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Active listings across channels
          </div>
        </button>

        {/* Card 4: Needs Review & Alerts */}
        <button
          type="button"
          onClick={() => onNavigate('action_center')}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-5 hover:border-amber-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                <AlertTriangle className="h-4 w-4" />
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600">
                <span>Needs Review &amp; Alerts</span>
                <span
                  title="Sum of scan reviews, unpriced stock, 90d+ aging items, pending price suggestions, failed syncs, and price outliers."
                  className="text-slate-400"
                >
                  <Info className="h-3.5 w-3.5" />
                </span>
              </span>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-amber-600 motion-safe:transition-colors motion-safe:duration-150" />
          </div>

          <div className="mt-3 text-2xl font-bold tabular-nums text-slate-900">
            {kpis.alertsTotal.toLocaleString('en-US')}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-600 tabular-nums">
            <span>{kpis.needsReviewCount} review</span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span>{kpis.missingPriceCount} unpriced</span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span>{kpis.aging90dCount} aging 90d+</span>
            {kpis.otherAlertsCount > 0 && (
              <>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span>{kpis.otherAlertsCount} sync/price</span>
              </>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Open Action Center to resolve
          </div>
        </button>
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

      {/* 3. Card Pipeline Strip (directly below KPIs) */}
      <section
        aria-label="Shop card pipeline"
        className="rounded-2xl border border-slate-200 bg-white p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 px-1">
          <div className="flex items-center gap-1.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Card Pipeline
            </h2>
            <span
              title="Scanned & Needs Review count scan queue cards; In Storage & Sold count physical copies; Listed counts active storefront listing quantity."
              className="text-slate-400 cursor-help"
            >
              <Info className="h-3.5 w-3.5" />
            </span>
          </div>
          <span className="text-xs text-slate-500">
            Click any stage to jump straight to that queue
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {pipelineStages.map((stage, idx) => (
            <button
              key={stage.id}
              type="button"
              onClick={() => onNavigate(stage.targetView, stage.preset)}
              className="group relative flex min-h-[60px] items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-2 text-left hover:border-emerald-300 hover:bg-emerald-50/40 motion-safe:transition-all motion-safe:duration-150"
            >
              <div>
                <div className="text-xs font-medium text-slate-600">{stage.label}</div>
                <div className="mt-0.5 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-lg font-bold text-slate-900">
                    {stage.count.toLocaleString('en-US')}
                  </span>
                  <span className="text-[11px] text-slate-500">{stage.unitLabel}</span>
                </div>
              </div>
              {idx < pipelineStages.length - 1 ? (
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 group-hover:text-emerald-600 motion-safe:transition-colors" />
              ) : (
                <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-300 group-hover:text-emerald-600 motion-safe:transition-colors" />
              )}
            </button>
          ))}
        </div>
      </section>

      {/* 4. Today's Action Queue (promoted above charts) */}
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
            className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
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
                  className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3 motion-safe:transition-colors motion-safe:duration-150 ${rowUrgencyStyle}`}
                >
                  <div className="min-w-0 flex-1">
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

                  <button
                    type="button"
                    onClick={() => onNavigate(item.targetView, item.preset)}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/50 hover:text-emerald-800 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap shrink-0"
                  >
                    <span>{item.ctaLabel}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Balanced 2-Column Visual Row (65% / 35%) */}
      <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] gap-6">
        {/* Left (65%): Sales & Profit Trend */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-nowrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-slate-900">Sales &amp; Profit Trend</h2>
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

            <div className="flex flex-wrap items-center gap-2">
              {/* Metric sliding segmented control */}
              <div
                role="tablist"
                aria-label="Trend metric"
                className="relative grid grid-cols-3 rounded-xl bg-slate-100 p-1"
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
                    className={`relative z-10 min-h-[36px] sm:min-h-[32px] px-2.5 py-1 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors motion-safe:duration-150 ${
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
                className="relative grid grid-cols-3 rounded-xl bg-slate-100 p-1"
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
                    className={`relative z-10 min-h-[36px] sm:min-h-[32px] px-2.5 py-1 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors motion-safe:duration-150 ${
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
                <button
                  type="button"
                  onClick={() => onNavigate('scanning')}
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
                >
                  <ScanLine className="h-3.5 w-3.5" />
                  <span>Start Scanning</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('marketplaces')}
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
                >
                  <Store className="h-3.5 w-3.5 text-slate-500" />
                  <span>Connect Store</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={trend.points}
                  margin={{top: 10, right: 12, left: 8, bottom: 4}}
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
                    cursor={{fill: '#F1F5F9'}}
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

        {/* Right (35%): Stock Snapshot by Game */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Stock Snapshot by Game</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Click any game to view filtered inventory.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Stock snapshot metric"
              className="relative grid grid-cols-2 rounded-xl bg-slate-100 p-1"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/2)] rounded-lg bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
                style={{transform: `translateX(${stockMode === 'value' ? 0 : 100}%)`}}
              />
              <button
                type="button"
                role="tab"
                aria-selected={stockMode === 'value'}
                onClick={() => setStockMode('value')}
                className={`relative z-10 min-h-[36px] sm:min-h-[32px] px-2.5 py-1 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors motion-safe:duration-150 ${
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
                className={`relative z-10 min-h-[36px] sm:min-h-[32px] px-2.5 py-1 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors motion-safe:duration-150 ${
                  stockMode === 'units' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Copy Count
              </button>
            </div>
          </div>

          {gameSnapshot.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl bg-slate-50/70 px-5 py-10 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
                <Layers className="h-5 w-5" />
              </div>
              <h3 className="mt-3 text-sm font-semibold text-slate-900">No inventory tracked yet</h3>
              <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                Scan your first cards to see how your stock breaks down across games.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('scanning')}
                className="mt-4 inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
              >
                <ScanLine className="h-3.5 w-3.5" />
                <span>Start Scanning</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={groupedGameSnapshot}
                      dataKey={stockMode}
                      nameKey="category"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={74}
                      paddingAngle={2}
                      onClick={(_data, index) => {
                        const slice = groupedGameSnapshot[index];
                        if (slice?.category === 'Other') {
                          onNavigate('inventory');
                        } else if (slice?.category) {
                          onNavigate('inventory', {inventoryCategory: slice.category});
                        }
                      }}
                      className="cursor-pointer outline-none"
                    >
                      {groupedGameSnapshot.map((slice) => (
                        <Cell
                          key={slice.category}
                          fill={slice.color}
                          stroke="#ffffff"
                          strokeWidth={2}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      allowEscapeViewBox={{x: false, y: false}}
                      wrapperStyle={{zIndex: 40, maxWidth: 'calc(100vw - 2rem)'}}
                      content={<DonutTooltip mode={stockMode} currency={currency} />}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="space-y-1.5">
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
                      className="w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs hover:bg-slate-50 motion-safe:transition-colors motion-safe:duration-150"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{backgroundColor: slice.color}}
                        />
                        <span className="font-medium text-slate-800">{slice.shortName}</span>
                      </span>
                      <span className="flex items-center gap-2 tabular-nums shrink-0">
                        <span className="font-semibold text-slate-900">{metricText}</span>
                        <span className="text-slate-500">({pct}%)</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 6. Bottom Row (65% / 35%): Recent Inventory + Storage Space / Compact AI Scans */}
      <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] gap-6 items-start">
        {/* Left (65%): Recent Inventory */}
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Recent Inventory</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Latest singles tracked across your boxes and binders.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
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
                    onClick={() => onNavigate('scanning')}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
                  >
                    <ScanLine className="h-3.5 w-3.5" />
                    <span>Scan Cards</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAddInventory}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Card</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-5 py-3 whitespace-nowrap">Card</th>
                      <th className="px-4 py-3 whitespace-nowrap">Game</th>
                      <th className="px-4 py-3 whitespace-nowrap">Shelf Slot</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">Qty</th>
                      <th className="px-5 py-3 text-right whitespace-nowrap">List Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {workspace.inventoryItems.slice(0, 6).map((item) => (
                      <tr
                        key={item.id}
                        onClick={() => onNavigate('inventory')}
                        className="cursor-pointer odd:bg-white even:bg-slate-50/40 hover:bg-emerald-50/35 motion-safe:transition-colors motion-safe:duration-150"
                      >
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="h-11 w-8 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100 flex items-center justify-center">
                              {item.image_url ? (
                                <img
                                  src={item.image_url}
                                  alt={item.title}
                                  className="h-full w-full object-cover"
                                  loading="lazy"
                                />
                              ) : (
                                <Layers className="h-3.5 w-3.5 text-slate-400" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 truncate">{item.title}</div>
                              <div className="text-xs text-slate-500 mt-0.5 tabular-nums truncate">
                                <span>{item.sku}</span>
                                <span className="mx-1.5" aria-hidden="true">·</span>
                                <span>{item.condition}</span>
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
                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          {item.category}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-xs font-medium text-slate-700 whitespace-nowrap">
                          {item.location_slot || 'Unassigned'}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-slate-900">
                          {item.quantity}
                        </td>
                        <td className="px-5 py-3 text-right tabular-nums font-semibold text-slate-900">
                          {formatMoney(item.list_price, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </div>

        {/* Right (35%): Storage Space & Compact AI Scans Footer */}
        <div className="space-y-4">
          {/* Storage Space */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-semibold text-slate-900">Storage Space</h2>
                <span
                  title="Allocated shelf slot sequence vs. max box capacity (includes historical slots, which can differ from active in-stock copies)."
                  className="text-slate-400 cursor-help"
                >
                  <Info className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('locations', {openNewLocation: true})}
                  className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Box</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('locations')}
                  className="inline-flex min-h-[36px] items-center text-xs font-semibold text-slate-600 hover:text-slate-900 whitespace-nowrap"
                >
                  Open Boxes
                </button>
              </div>
            </div>

            {workspace.storageLocations.length === 0 ? (
              <div className="p-6 text-center">
                <p className="text-xs text-slate-500">
                  No storage boxes yet. Create your first cabinet or binder to assign slots automatically.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('locations', {openNewLocation: true})}
                  className="mt-3 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Storage Box</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {workspace.storageLocations.map((loc) => {
                  const pct = Math.min(
                    100,
                    Math.round((loc.last_sequence_num / Math.max(1, loc.max_capacity)) * 100),
                  );
                  const nextSlot =
                    loc.last_sequence_num < loc.max_capacity
                      ? formatSlotCode(loc.prefix, loc.last_sequence_num + 1)
                      : `${loc.next_prefix || 'Next'}-001`;
                  const barColor =
                    pct >= 100
                      ? 'bg-red-500'
                      : pct >= 85
                        ? 'bg-amber-500'
                        : 'bg-emerald-600';

                  return (
                    <div key={loc.id} className="px-5 py-3.5">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="font-semibold text-slate-900">{loc.name}</span>
                        <span className="tabular-nums text-xs font-semibold text-slate-600 whitespace-nowrap">
                          {loc.last_sequence_num} / {loc.max_capacity}
                        </span>
                      </div>
                      <div className="mt-2 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full motion-safe:transition-all motion-safe:duration-200 ${barColor}`}
                          style={{width: `${pct}%`}}
                        />
                      </div>
                      <div className="mt-1.5 text-xs text-slate-500">
                        <span>Area: {loc.zone}</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>
                          Next open slot:{' '}
                          <span className="font-semibold tabular-nums text-slate-700">
                            {nextSlot}
                          </span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Slim AI Scans This Month Footer Card */}
          <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ScanLine className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                <span className="text-xs font-semibold text-slate-900 truncate">
                  AI Scans This Month
                </span>
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600 whitespace-nowrap">
                  {scanAllowance.planLabel}
                </span>
              </div>
              <span className="text-xs font-semibold tabular-nums text-slate-700 whitespace-nowrap">
                {scanAllowance.used.toLocaleString('en-US')} / {scanAllowance.limit.toLocaleString('en-US')}
              </span>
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

            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>Resets on the 1st of each month</span>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="font-semibold text-emerald-700 hover:underline whitespace-nowrap"
              >
                Manage Plan
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Camera,
  ChevronDown,
  Download,
  Layers,
  Printer,
  ScanLine,
  Store,
  TrendingUp,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {FinishBadge, MarketplaceChannelBadge} from '@/src/components/ui/CardTableCells';
import {CardThumbnail} from '@/src/components/ui/CardThumbnail';
import {PageHeaderCard} from '@/src/components/ui/PageHeaderCard';
import {useToast} from '@/src/components/ui/ToastProvider';
import {
  computeAnalyticsSalesSummary,
  computeAnalyticsTimeline,
  computeChannelBreakdown,
  computeProfitWaterfall,
  computeSalesAndProfitReport,
  computeSalesByGame,
  computeStockAgeBreakdown,
  computeTopMovers,
  type AnalyticsTimeframe,
} from '@/src/lib/analytics/metrics';
import {
  convertAmount,
  DEFAULT_FX_RATES,
  formatMoney,
  getCurrencySymbol,
  getOrgCurrencyContext,
  resolveItemMarketPriceUsd,
  roundMoney,
} from '@/src/lib/currency';
import {getBillingUsageSummary, resolveWorkspaceBillingRecord} from '@/src/lib/billing/plans';
import {findReadyToListItems} from '@/src/lib/dashboard/metrics';
import {serializeCsv} from '@/src/lib/exports/marketplaceCsv';
import {getLanguageShortBadge, normalizeLanguage} from '@/src/lib/scanning/language';
import type {
  MarketplacePlatform,
  NavViewId,
  OrderPlatform,
  SupportedCurrency,
  TenantWorkspace,
} from '@/src/types/domain';

export interface NavigationPresetFilter {
  tab?: string;
  ordersStatus?: string;
  inventoryStatus?: string;
  inventoryCategory?: string;
  inventoryItemIds?: string[];
  inventoryLocationIds?: string[];
  openImportCsv?: boolean;
  openNewLocation?: boolean;
  scanningNeedsReview?: boolean;
}

interface AnalyticsViewProps {
  workspace: TenantWorkspace;
  onNavigate?: (view: NavViewId, preset?: NavigationPresetFilter) => void;
}

type AnalyticsTab =
  | 'overview'
  | 'sales_profit'
  | 'inventory'
  | 'scanning';

const ANALYTICS_TABS: Array<{id: AnalyticsTab; label: string}> = [
  {id: 'overview', label: 'Overview'},
  {id: 'sales_profit', label: 'Sales & Profit'},
  {id: 'inventory', label: 'Inventory'},
  {id: 'scanning', label: 'Scanning'},
];

function readInitialTabFromUrl(): AnalyticsTab {
  if (typeof window === 'undefined') {
    return 'overview';
  }
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('tab')?.toLowerCase() ?? '';
  if (raw === 'marketplaces') {
    params.set('tab', 'sales');
    const url = new URL(window.location.href);
    url.search = params.toString();
    window.history.replaceState({}, '', url.toString());
    return 'sales_profit';
  }
  if (raw === 'sales' || raw === 'sales_profit') {
    return 'sales_profit';
  }
  if (raw === 'inventory') {
    return 'inventory';
  }
  if (raw === 'scanning') {
    return 'scanning';
  }
  return 'overview';
}

const TIMEFRAME_OPTIONS: Array<{id: AnalyticsTimeframe; label: string}> = [
  {id: '7d', label: '7D'},
  {id: '30d', label: '30D'},
  {id: '90d', label: '90D'},
  {id: 'ytd', label: 'YTD'},
  {id: 'all', label: 'All'},
];

const VALID_TIMEFRAME_IDS = new Set<string>(TIMEFRAME_OPTIONS.map((t) => t.id));

function readInitialRangeFromUrl(): AnalyticsTimeframe {
  if (typeof window === 'undefined') {
    return '30d';
  }
  const raw = new URLSearchParams(window.location.search).get('range')?.toLowerCase() ?? '';
  return VALID_TIMEFRAME_IDS.has(raw) ? (raw as AnalyticsTimeframe) : '30d';
}

const SHORT_GAME_NAMES: Record<string, string> = {
  'Magic: The Gathering': 'MTG',
  'Pokémon TCG': 'Pokémon',
  'Disney Lorcana': 'Lorcana',
  'Dragon Ball Super': 'DBS',
  'Star Wars: Unlimited': 'SWU',
  'Flesh and Blood': 'FaB',
  'Sports Cards': 'Sports',
  'Yu-Gi-Oh!': 'Yu-Gi-Oh!',
  'Union Arena': 'Union',
  'One Piece': 'One Piece',
  'Gundam Card Game': 'Gundam',
  Gundam: 'Gundam',
  'Grand Archive': 'Grand Archive',
  'Final Fantasy TCG': 'FFTCG',
};

function abbreviateCategory(name: string): string {
  return SHORT_GAME_NAMES[name] ?? (name.length > 12 ? `${name.slice(0, 11)}…` : name);
}

function formatCompactAxisTick(value: number, currency: SupportedCurrency = 'USD'): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  const sym = getCurrencySymbol(currency);
  if (abs >= 1000) {
    const k = abs / 1000;
    return `${sign}${sym}${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return `${sign}${sym}${Math.round(abs)}`;
}

const CHART_COLORS = ['#059669', '#2563EB', '#4F46E5', '#D97706', '#64748B'];

function RichTooltip({
  active,
  payload,
  label,
  currency,
  totalForPct,
  isCount,
}: {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
    payload?: Record<string, unknown>;
  }>;
  label?: string;
  currency: SupportedCurrency;
  totalForPct?: number;
  isCount?: boolean;
}) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const rawPayload = payload[0]?.payload;
  const heading =
    (typeof rawPayload?.category === 'string' ? rawPayload.category : null) ??
    (typeof rawPayload?.fullDate === 'string' ? rawPayload.fullDate : null) ??
    (typeof rawPayload?.platform === 'string' ? rawPayload.platform : null) ??
    label ??
    payload[0]?.name ??
    '';
  const ordersCount =
    typeof rawPayload?.orders === 'number' ? rawPayload.orders : null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-lg text-xs">
      {heading && <div className="font-semibold text-slate-900 mb-1.5">{heading}</div>}
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const num = Number(entry.value ?? 0);
          const pct =
            totalForPct && totalForPct > 0
              ? ` (${Math.round((num / totalForPct) * 100)}%)`
              : '';
          return (
            <div key={`${entry.name}-${idx}`} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-sm shrink-0"
                  style={{backgroundColor: entry.color || '#2563EB'}}
                />
                <span>{entry.name}</span>
              </span>
              <span className="font-semibold tabular-nums text-slate-900">
                {isCount ? `${num} cards` : formatMoney(num, currency)}
                {pct}
              </span>
            </div>
          );
        })}
        {ordersCount !== null && (
          <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1 mt-1 text-slate-500">
            <span>Orders</span>
            <span className="font-semibold tabular-nums text-slate-800">{ordersCount}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function SeriesLegendButton({
  label,
  color,
  active,
  onClick,
}: {
  label: string;
  color: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-2 rounded-xl border px-3 py-1 text-xs font-medium whitespace-nowrap motion-safe:transition-all motion-safe:duration-150 ${
        active
          ? 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
          : 'border-slate-200/70 bg-slate-50 text-slate-400 line-through'
      }`}
      aria-pressed={active}
    >
      <span
        className="inline-block h-2.5 w-2.5 rounded-sm shrink-0 motion-safe:transition-opacity"
        style={{backgroundColor: color, opacity: active ? 1 : 0.35}}
      />
      <span>{label}</span>
    </button>
  );
}

function AnalyticsEmptyCard({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: typeof BarChart3;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center rounded-2xl bg-slate-50/80 px-6 py-10 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
        <Icon className="h-5 w-5" />
      </div>
      <h4 className="mt-3 text-sm font-semibold text-slate-900">{title}</h4>
      <p className="mt-1 max-w-sm text-xs text-slate-500 leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap"
        >
          <span>{actionLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

interface AnalyticsColumn<T> {
  id: string;
  label: string;
  align?: 'left' | 'right';
  sortValue: (row: T) => string | number;
  renderDesktop: (row: T) => ReactNode;
}

function AnalyticsResponsiveTable<T>({
  rows,
  columns,
  getRowKey,
  renderMobileRow,
  onRowClick,
  emptyTitle,
  pageSize = 10,
}: {
  rows: T[];
  columns: AnalyticsColumn<T>[];
  getRowKey: (row: T) => string;
  renderMobileRow: (row: T) => ReactNode;
  onRowClick?: (row: T) => void;
  emptyTitle: string;
  pageSize?: number;
}) {
  const [sortState, setSortState] = useState<{id: string; dir: 'asc' | 'desc'}>({
    id: columns[0]?.id ?? '',
    dir: 'desc',
  });
  const [page, setPage] = useState(1);
  const sortedRows = useMemo(() => {
    const col = columns.find((c) => c.id === sortState.id);
    if (!col) return rows;
    return [...rows].sort((a, b) => {
      const av = col.sortValue(a);
      const bv = col.sortValue(b);
      const aEmpty = av === '' || av === null || av === undefined;
      const bEmpty = bv === '' || bv === null || bv === undefined;
      if (aEmpty && bEmpty) return 0;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      const result =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv), undefined, {
              numeric: true,
              sensitivity: 'base',
            });
      return sortState.dir === 'asc' ? result : -result;
    });
  }, [rows, columns, sortState]);
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = sortedRows.slice((safePage - 1) * pageSize, safePage * pageSize);
  const toggleSort = (id: string) => {
    setSortState((prev) =>
      prev.id === id ? {id, dir: prev.dir === 'asc' ? 'desc' : 'asc'} : {id, dir: 'asc'},
    );
    setPage(1);
  };
  if (rows.length === 0) {
    return <div className="p-8 text-center text-xs text-slate-500">{emptyTitle}</div>;
  }
  return (
    <div className="flex-1">
      <div className="divide-y divide-slate-200 md:hidden">
        {pagedRows.map((row) =>
          onRowClick ? (
            <button
              key={getRowKey(row)}
              type="button"
              onClick={() => onRowClick(row)}
              className="flex w-full items-start gap-3 p-3.5 text-left hover:bg-emerald-50/30 motion-safe:transition-colors"
            >
              {renderMobileRow(row)}
            </button>
          ) : (
            <div key={getRowKey(row)} className="flex items-start gap-3 p-3.5">
              {renderMobileRow(row)}
            </div>
          ),
        )}
      </div>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 z-20 border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              {columns.map((col, idx) => (
                <th
                  key={col.id}
                  aria-sort={
                    sortState.id === col.id
                      ? sortState.dir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className={`whitespace-nowrap px-3 py-2.5 font-semibold ${
                    col.align === 'right' ? 'text-right' : 'text-left'
                  } ${idx === 0 ? 'sticky left-0 z-20 bg-slate-50 px-4' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => toggleSort(col.id)}
                    className={`inline-flex min-h-[44px] md:min-h-[32px] items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                      sortState.id === col.id ? 'text-emerald-700' : 'hover:text-slate-900'
                    }`}
                  >
                    {col.label}
                    <span
                      aria-hidden="true"
                      className={sortState.id === col.id ? 'text-emerald-600' : 'text-slate-400'}
                    >
                      {sortState.id === col.id
                        ? sortState.dir === 'asc'
                          ? '↑'
                          : '↓'
                        : '⇅'}
                    </span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {pagedRows.map((row) => (
              <tr
                key={getRowKey(row)}
                tabIndex={onRowClick ? 0 : undefined}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={
                  onRowClick
                    ? (event) => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
                className={
                  onRowClick
                    ? 'cursor-pointer odd:bg-white even:bg-slate-50/40 hover:bg-emerald-50/40 focus-within:bg-emerald-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/40'
                    : 'odd:bg-white even:bg-slate-50/40'
                }
              >
                {columns.map((col, idx) => (
                  <td
                    key={col.id}
                    className={`px-3 py-2.5 ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    } ${idx === 0 ? 'sticky left-0 z-10 bg-inherit px-4 font-semibold text-slate-900' : ''}`}
                  >
                    {col.renderDesktop(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-2.5 text-xs text-slate-600">
        <span className="tabular-nums">
          Showing {pagedRows.length} of {sortedRows.length}
        </span>
        {totalPages > 1 && (
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold disabled:opacity-40"
            >
              Prev
            </button>
            <span className="tabular-nums">{safePage} / {totalPages}</span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold disabled:opacity-40"
            >
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function AnalyticsView({workspace, onNavigate}: AnalyticsViewProps) {
  const {pushToast} = useToast();
  const [activeTab, setActiveTabState] = useState<AnalyticsTab>(() =>
    readInitialTabFromUrl(),
  );
  const setActiveTab = (next: AnalyticsTab) => {
    setActiveTabState(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', next === 'sales_profit' ? 'sales' : next);
      window.history.replaceState({}, '', url.toString());
    }
  };
  const [timeframe, setTimeframeState] = useState<AnalyticsTimeframe>(() =>
    readInitialRangeFromUrl(),
  );
  const [comparePrevious, setComparePrevious] = useState(false);
  const [topCardMetric, setTopCardMetric] = useState<'market' | 'list'>('market');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const exportMenuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!exportMenuRef.current?.contains(event.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setExportMenuOpen(false);
      exportMenuButtonRef.current?.focus({preventScroll: true});
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [exportMenuOpen]);
  const [salesChannelFilter, setSalesChannelFilter] = useState<'all' | OrderPlatform>('all');
  const [salesChartKindOverride, setSalesChartKindOverride] = useState<
    'area' | 'line' | 'bar' | null
  >(null);

  const setTimeframe = (next: AnalyticsTimeframe) => {
    setTimeframeState(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('range', next);
      window.history.replaceState({}, '', url.toString());
    }
  };

  // Interactive legend visibility state
  const [showValueSeries, setShowValueSeries] = useState(true);
  const [showCostSeries, setShowCostSeries] = useState(true);
  const [showGameSalesSeries, setShowGameSalesSeries] = useState(true);
  const [showGameProfitSeries, setShowGameProfitSeries] = useState(true);
  const [showRevenueSeries, setShowRevenueSeries] = useState(true);
  const [showFeesSeries, setShowFeesSeries] = useState(true);
  const [showChannelRevenue, setShowChannelRevenue] = useState(true);
  const [showChannelFees, setShowChannelFees] = useState(true);
  const [showChannelNet, setShowChannelNet] = useState(true);
  const [hideZeroChannels, setHideZeroChannels] = useState(false);
  const [channelChartType, setChannelChartType] = useState<'donut' | 'line'>('donut');

  const currency = getOrgCurrencyContext(workspace.organization).baseCurrency;
  const currencySymbolLabel =
    currency === 'CAD' ? 'CA$' : currency === 'USD' ? 'US$' : currency === 'EUR' ? '€' : currency;

  const {filteredOrders, summary: salesMetrics, cogsByOrderId} = useMemo(
    () => computeAnalyticsSalesSummary(workspace, timeframe),
    [workspace, timeframe],
  );

  const salesAndProfitReport = useMemo(
    () =>
      computeSalesAndProfitReport({
        workspace,
        timeframe,
        channelFilter: salesChannelFilter,
        includePreviousPeriod: comparePrevious,
      }),
    [workspace, timeframe, salesChannelFilter, comparePrevious],
  );

  const activeSaleDaysCount = useMemo(
    () => salesAndProfitReport.timeline.filter((pt) => pt.orders > 0).length,
    [salesAndProfitReport.timeline],
  );
  const effectiveSalesChartKind: 'area' | 'line' | 'bar' =
    salesChartKindOverride ?? (activeSaleDaysCount < 7 ? 'bar' : 'area');

  const salesTimelineData = useMemo(
    () => computeAnalyticsTimeline(filteredOrders, cogsByOrderId, timeframe),
    [filteredOrders, cogsByOrderId, timeframe],
  );

  const channelBreakdownData = useMemo(
    () => computeChannelBreakdown(workspace, filteredOrders),
    [workspace, filteredOrders],
  );

  const activeRevenueChannels = useMemo(
    () => channelBreakdownData.filter((c) => c.revenue > 0),
    [channelBreakdownData],
  );

  const cardsSoldByPlatform = useMemo(() => {
    const orderPlatformMap = new Map(filteredOrders.map((o) => [o.id, o.platform]));
    const counts = new Map<OrderPlatform, number>();
    for (const line of workspace.orderItems) {
      const plat = orderPlatformMap.get(line.order_id);
      if (!plat) continue;
      counts.set(plat, (counts.get(plat) ?? 0) + line.quantity);
    }
    return counts;
  }, [filteredOrders, workspace.orderItems]);

  const marketplacesChannelRows = useMemo(() => {
    const totalSales = channelBreakdownData.reduce((s, c) => s + c.revenue, 0);
    return [...channelBreakdownData]
      .sort((a, b) => {
        const aZero = a.revenue <= 0;
        const bZero = b.revenue <= 0;
        if (aZero !== bZero) return aZero ? 1 : -1;
        if (b.revenue !== a.revenue) return b.revenue - a.revenue;
        return a.platform.localeCompare(b.platform);
      })
      .map((c) => ({
        ...c,
        cardsSold: cardsSoldByPlatform.get(c.platformKey) ?? 0,
        netAfterFees: roundMoney(c.revenue - c.fees),
        effFeePct: c.revenue > 0 ? Math.round((c.fees / c.revenue) * 1000) / 10 : null,
        sharePct:
          totalSales > 0 && c.revenue > 0 ? Math.round((c.revenue / totalSales) * 100) : 0,
      }));
  }, [channelBreakdownData, cardsSoldByPlatform]);

  const marketplacesTotals = useMemo(() => {
    const orders = marketplacesChannelRows.reduce((s, c) => s + c.orders, 0);
    const cardsSold = marketplacesChannelRows.reduce((s, c) => s + c.cardsSold, 0);
    const grossSales = roundMoney(marketplacesChannelRows.reduce((s, c) => s + c.revenue, 0));
    const fees = roundMoney(marketplacesChannelRows.reduce((s, c) => s + c.fees, 0));
    const netAfterFees = roundMoney(grossSales - fees);
    const blendedEffFeePct =
      grossSales > 0 ? Math.round((fees / grossSales) * 1000) / 10 : null;
    return {
      orders,
      cardsSold,
      grossSales,
      fees,
      netAfterFees,
      blendedEffFeePct,
    };
  }, [marketplacesChannelRows]);

  const visibleMarketplacesChartRows = useMemo(
    () =>
      hideZeroChannels
        ? marketplacesChannelRows.filter((c) => c.revenue > 0)
        : marketplacesChannelRows,
    [hideZeroChannels, marketplacesChannelRows],
  );

  const channelTimelineData = useMemo(() => {
    const byDay = new Map<
      string,
      {
        key: string;
        date: string;
        fullDate: string;
        shopify: number;
        ebay: number;
        square: number;
        wix: number;
        manual: number;
      }
    >();
    const sorted = [...filteredOrders].sort(
      (a, b) => new Date(a.ordered_at).getTime() - new Date(b.ordered_at).getTime(),
    );
    for (const ord of sorted) {
      const dt = new Date(ord.ordered_at);
      const valid = Number.isFinite(dt.getTime());
      const key = valid ? ord.ordered_at.slice(0, 10) : ord.ordered_at;
      const dateLabel = valid
        ? dt.toLocaleDateString('en-US', {month: 'short', day: 'numeric'})
        : ord.ordered_at.slice(5, 10);
      const fullDate = valid
        ? dt.toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'})
        : key;
      const cur = byDay.get(key) ?? {
        key,
        date: dateLabel,
        fullDate,
        shopify: 0,
        ebay: 0,
        square: 0,
        wix: 0,
        manual: 0,
      };
      const plat = ord.platform as 'shopify' | 'ebay' | 'square' | 'wix' | 'manual';
      if (plat in cur) {
        const fx = ord.fx_rate_snapshot && ord.fx_rate_snapshot > 0 ? ord.fx_rate_snapshot : 1;
        cur[plat] = roundMoney(cur[plat] + ord.total_amount * fx);
      }
      byDay.set(key, cur);
    }
    return Array.from(byDay.values());
  }, [filteredOrders]);

  const categoryValuationData = useMemo(() => {
    const byCat = new Map<string, {skus: number; units: number; value: number; cost: number}>();
    for (const item of workspace.inventoryItems) {
      if (item.status === 'archived') {
        continue;
      }
      const cur = byCat.get(item.category) ?? {skus: 0, units: 0, value: 0, cost: 0};
      cur.skus += 1;
      cur.units += item.quantity;
      cur.value += item.quantity * item.list_price;
      cur.cost += item.quantity * item.cost_basis;
      byCat.set(item.category, cur);
    }
    return Array.from(byCat.entries())
      .map(([category, stats]) => ({
        category,
        shortName: abbreviateCategory(category),
        skus: stats.skus,
        units: stats.units,
        value: roundMoney(stats.value),
        cost: roundMoney(stats.cost),
      }))
      .sort((a, b) => b.value - a.value);
  }, [workspace.inventoryItems]);

  const totalCatalogValue = useMemo(
    () => roundMoney(categoryValuationData.reduce((s, c) => s + c.value, 0)),
    [categoryValuationData],
  );
  const totalCatalogCost = useMemo(
    () => roundMoney(categoryValuationData.reduce((s, c) => s + c.cost, 0)),
    [categoryValuationData],
  );
  const {unpricedItemsCount, totalMarketValue} = useMemo(() => {
    const ctx = getOrgCurrencyContext(workspace.organization);
    let unpriced = 0;
    let marketTotal = 0;
    for (const item of workspace.inventoryItems) {
      if (item.deleted_at || item.quantity <= 0) continue;
      if (!item.list_price || item.list_price <= 0) unpriced += 1;
      const usd = resolveItemMarketPriceUsd(item);
      if (usd != null && usd > 0) {
        const converted = convertAmount(
          usd,
          'USD',
          currency,
          ctx.fxRates ?? DEFAULT_FX_RATES,
        );
        if (converted != null) {
          marketTotal += converted * item.quantity;
        }
      }
    }
    return {
      unpricedItemsCount: unpriced,
      totalMarketValue: roundMoney(marketTotal),
    };
  }, [workspace.inventoryItems, workspace.organization, currency]);
  const unrealizedMargin = roundMoney(totalCatalogValue - totalCatalogCost);

  const topMovers = useMemo(
    () => computeTopMovers(workspace, filteredOrders),
    [workspace, filteredOrders],
  );

  // Top 5 Cards: sold-profit ranking when sales exist, otherwise rank stock by
  // market value (default) or list price so unpriced high-value cards are not buried.
  const topMoverRows = useMemo(() => {
    if (topMovers.mode === 'sold_profit') {
      return topMovers.rows.map((row) => ({
        ...row,
        item: workspace.inventoryItems.find((i) => i.id === row.id) ?? null,
      }));
    }
    const ctx = getOrgCurrencyContext(workspace.organization);
    return workspace.inventoryItems
      .filter((i) => i.status !== 'archived' && i.status !== 'sold_out' && i.quantity > 0)
      .map((item) => {
        let unitAmount = 0;
        if (topCardMetric === 'market') {
          const usd = resolveItemMarketPriceUsd(item);
          if (usd != null && usd > 0) {
            unitAmount =
              convertAmount(usd, 'USD', currency, ctx.fxRates ?? DEFAULT_FX_RATES) ?? 0;
          }
        } else {
          unitAmount = item.list_price;
        }
        return {
          id: item.id,
          title: item.title,
          category: item.category,
          setLabel: `${item.set_name} #${item.card_number}`,
          units: item.quantity,
          metricAmount: roundMoney(item.quantity * unitAmount),
          secondaryLabel: '',
          item,
        };
      })
      .sort((a, b) => b.metricAmount - a.metricAmount)
      .slice(0, 5);
  }, [topMovers, workspace.inventoryItems, workspace.organization, currency, topCardMetric]);

  const salesByGameData = useMemo(
    () =>
      computeSalesByGame(workspace, filteredOrders).map((row) => ({
        ...row,
        shortName: abbreviateCategory(row.category),
      })),
    [workspace, filteredOrders],
  );

  const stockAge = useMemo(() => computeStockAgeBreakdown(workspace), [workspace]);

  const waterfallSteps = useMemo(
    () => computeProfitWaterfall(salesMetrics),
    [salesMetrics],
  );

  const scanStats = useMemo(() => {
    const total = workspace.scanItems.length;
    const manualReview = workspace.scanItems.filter((s) => s.status === 'manual_review').length;
    const avgConfidence =
      total > 0
        ? Math.round(
            (workspace.scanItems.reduce(
              (s, i) => s + (i.confidence > 1 ? i.confidence / 100 : i.confidence),
              0,
            ) /
              total) *
              100,
          )
        : null;
    const byStatus = [
      {
        name: 'Auto-Sorted',
        count: workspace.scanItems.filter((s) => s.status === 'confirmed').length,
      },
      {name: 'Needs Review', count: manualReview},
      {
        name: 'Added to Stock',
        count: workspace.scanItems.filter((s) => s.status === 'committed').length,
      },
      {name: 'Waiting', count: workspace.scanItems.filter((s) => s.status === 'pending').length},
    ].filter((r) => r.count > 0);
    const reasonCounts = new Map<string, number>();
    for (const item of workspace.scanItems) {
      const rawReason =
        item.raw_ai_payload?.diagnosticReason ?? item.raw_ai_payload?.sorter_reason;
      const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
      if (!reason && item.status !== 'manual_review') continue;
      const lower = reason.toLowerCase();
      let bucket = 'Needs Human Check';
      if (lower.includes('glare') || lower.includes('sleeve') || lower.includes('reflection')) {
        bucket = 'Glare / Sleeve Reflection';
      } else if (lower.includes('blur') || lower.includes('focus') || lower.includes('unreadable')) {
        bucket = 'Blur / Focus';
      } else if (lower.includes('finish') || lower.includes('foil') || lower.includes('holo')) {
        bucket = 'Finish Check';
      } else if (lower.includes('language') || lower.includes('lang')) {
        bucket = 'Language Check';
      } else if (lower.includes('rate') || lower.includes('429') || lower.includes('timeout')) {
        bucket = 'Rate Limit / Timeout';
      } else if (lower.includes('parse') || lower.includes('json') || lower.includes('crop')) {
        bucket = 'Parse / Crop Issue';
      }
      if (item.status === 'manual_review' || bucket !== 'Needs Human Check') {
        reasonCounts.set(bucket, (reasonCounts.get(bucket) ?? 0) + 1);
      }
    }
    const topFailureReasons = Array.from(reasonCounts.entries())
      .map(([reason, count]) => ({reason, count}))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    return {total, manualReview, avgConfidence, byStatus, topFailureReasons};
  }, [workspace.scanItems]);

  const timeframeLabel =
    TIMEFRAME_OPTIONS.find((t) => t.id === timeframe)?.label ?? '30D';
  const timeframeIndex = TIMEFRAME_OPTIONS.findIndex((t) => t.id === timeframe);

  const hasSalesInPeriod = salesMetrics.orderCount > 0;
  const readyToListCount = useMemo(
    () => findReadyToListItems(workspace).length,
    [workspace],
  );
  const exportRowCount = useMemo(() => {
    if (activeTab === 'overview') return hasSalesInPeriod ? salesByGameData.length : 0;
    if (activeTab === 'sales_profit') {
      return salesAndProfitReport.orderCount > 0 ? salesAndProfitReport.timeline.length : 0;
    }
    if (activeTab === 'inventory') return categoryValuationData.length;
    return workspace.scanSessions.length;
  }, [
    activeTab,
    hasSalesInPeriod,
    salesByGameData.length,
    salesAndProfitReport.orderCount,
    salesAndProfitReport.timeline.length,
    categoryValuationData.length,
    workspace.scanSessions.length,
  ]);

  const handleExportTabCsv = () => {
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];
    let slug: string = activeTab;

    if (activeTab === 'overview') {
      headers = ['Game', 'Orders', 'Cards Sold', 'Total Sales', 'Take-Home Profit', 'Margin (%)'];
      rows = salesByGameData.map((r) => [
        r.category,
        r.orders,
        r.units,
        r.totalSales.toFixed(2),
        r.netProfit.toFixed(2),
        r.marginPct !== null ? r.marginPct.toFixed(1) : '—',
      ]);
      slug = 'overview-sales-by-game';
    } else if (activeTab === 'sales_profit') {
      headers = ['Date', 'Orders', 'Total Sales', 'Marketplace Fees', 'Net Profit'];
      rows = salesAndProfitReport.timeline.map((r) => [
        r.fullDate,
        r.orders,
        r.totalSales.toFixed(2),
        r.fees.toFixed(2),
        r.netProfit.toFixed(2),
      ]);
    } else if (activeTab === 'inventory') {
      headers = [
        'Card Game',
        'Unique Cards',
        'Total Copies',
        'Cost Basis',
        'Est. Potential Profit',
        'Catalog Share (%)',
        'Total Retail Value',
      ];
      rows = categoryValuationData.map((r) => {
        const share =
          totalCatalogValue > 0 ? Math.round((r.value / totalCatalogValue) * 100) : 0;
        return [
          r.category,
          r.skus,
          r.units,
          r.cost.toFixed(2),
          roundMoney(r.value - r.cost).toFixed(2),
          share,
          r.value.toFixed(2),
        ];
      });
    } else {
      headers = ['Session', 'Mode', 'Cards Scanned'];
      rows = workspace.scanSessions.map((s) => [
        s.name,
        s.mode === 'scan_and_sift' ? 'Scan & Sift' : 'Standard Scan',
        s.total_scanned,
      ]);
    }

    const csvText = serializeCsv(headers, rows);
    const filename = `deckledger-analytics-${slug}-${timeframe}.csv`;
    const blob = new Blob([csvText], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    pushToast({
      tone: 'success',
      title: 'Analytics CSV exported',
      description: `Downloaded ${rows.length} ${rows.length === 1 ? 'row' : 'rows'} to ${filename}.`,
    });
  };

  return (
    <div className="space-y-4">
      {/* 1. Header + Timeframe + Export CSV + Single-Row Scrollable 5 Tabs */}
      <PageHeaderCard className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Shop Analytics</h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5 leading-snug">
              Track sales, take-home profit after marketplace fees, catalog value by game, and scanning accuracy.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="relative hidden sm:grid grid-cols-5 rounded-xl bg-slate-100 p-1 overflow-x-auto"
              role="tablist"
              aria-label="Analytics timeframe"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/5)] rounded-lg border border-slate-300 bg-white shadow-sm motion-safe:transition-transform motion-safe:duration-200"
                style={{transform: `translateX(${Math.max(0, timeframeIndex) * 100}%)`}}
              />
              {TIMEFRAME_OPTIONS.map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  role="tab"
                  aria-selected={timeframe === tf.id}
                  onClick={() => setTimeframe(tf.id)}
                  className={`relative z-10 min-h-[44px] sm:min-h-[34px] px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors motion-safe:duration-150 ${
                    timeframe === tf.id
                      ? 'text-slate-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tf.label}
                </button>
              ))}
            </div>

            <div
              className="flex w-full gap-1.5 overflow-x-auto pb-1 snap-x snap-mandatory sm:hidden"
              role="tablist"
              aria-label="Analytics timeframe mobile"
            >
              {TIMEFRAME_OPTIONS.map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  role="tab"
                  aria-selected={timeframe === tf.id}
                  onClick={() => setTimeframe(tf.id)}
                  className={`min-h-[44px] shrink-0 snap-start rounded-xl border px-3 text-xs font-semibold whitespace-nowrap ${
                    timeframe === tf.id
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  {tf.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={exportRowCount === 0}
              title={
                exportRowCount === 0
                  ? 'No rows to export in this view'
                  : 'Export current tab to CSV'
              }
              onClick={handleExportTabCsv}
              className="print:hidden hidden min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-slate-200 disabled:hover:bg-white disabled:hover:text-slate-700 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap sm:inline-flex sm:min-h-[38px]"
            >
              <Download className="h-3.5 w-3.5 text-emerald-600" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="print:hidden hidden min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors motion-safe:duration-150 whitespace-nowrap sm:inline-flex sm:min-h-[38px]"
            >
              <Printer className="h-3.5 w-3.5 text-slate-600" />
              <span>Print / PDF</span>
            </button>
            <div ref={exportMenuRef} className="relative sm:hidden">
              <button
                ref={exportMenuButtonRef}
                type="button"
                onClick={() => setExportMenuOpen((prev) => !prev)}
                aria-expanded={exportMenuOpen}
                aria-haspopup="menu"
                className="print:hidden inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-emerald-600" />
                <span>Export</span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
              </button>
              {exportMenuOpen && (
                <div
                  role="menu"
                  aria-label="Export options"
                  className="absolute right-0 z-30 mt-1 w-44 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
                >
                  <button
                    type="button"
                    disabled={exportRowCount === 0}
                    onClick={() => {
                      setExportMenuOpen(false);
                      handleExportTabCsv();
                    }}
                    className="flex w-full min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Download className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Export CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      window.print();
                    }}
                    className="flex w-full min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5 text-slate-600" />
                    <span>Print / PDF</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Analytics sections"
          className="print:hidden flex w-full max-w-full flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap no-scrollbar rounded-xl bg-slate-100 p-1 self-start sm:inline-flex sm:w-auto"
        >
          {ANALYTICS_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[44px] sm:min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 motion-safe:transition-all motion-safe:duration-150 ${
                  active
                    ? 'bg-white text-slate-900 font-medium shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </PageHeaderCard>

      {/* 2. Top 4 KPI Cards (Overview Tab Only) */}
      {activeTab === 'overview' && (
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: Gross Sales */}
        <button
          type="button"
          onClick={() => onNavigate?.('orders')}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-4 hover:border-blue-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                <BarChart3 className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">
                Gross Sales ({timeframeLabel})
              </span>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-blue-600 motion-safe:transition-colors" />
          </div>
          <div className="mt-3 text-2xl font-bold tabular-nums text-slate-900">
            {formatMoney(salesMetrics.gross, currency)}
          </div>
          <div className="mt-2 text-xs text-slate-500 tabular-nums">
            {salesMetrics.orderCount} {salesMetrics.orderCount === 1 ? 'order' : 'orders'} · View orders
          </div>
        </button>

        {/* KPI 2: Take-Home Profit */}
        <button
          type="button"
          onClick={() => setActiveTab('sales_profit')}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-4 hover:border-emerald-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <TrendingUp className="h-4 w-4" />
              </span>
              <span className="text-xs font-semibold text-slate-600">
                Take-Home Profit ({timeframeLabel})
              </span>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-emerald-600 motion-safe:transition-colors" />
          </div>
          <div className="mt-3 text-2xl font-bold tabular-nums text-emerald-700">
            {formatMoney(salesMetrics.netProfit, currency)}
          </div>
          <div className="mt-2 text-xs text-slate-500 tabular-nums">
            {salesMetrics.marginPct}% net margin after fees, shipping &amp; card cost
          </div>
        </button>

        {/* KPI 3: Catalog Retail Value (Priced only / Live total) */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => onNavigate?.('inventory')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onNavigate?.('inventory');
            }
          }}
          className="group cursor-pointer text-left rounded-2xl border border-slate-200 bg-white p-4 hover:border-indigo-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                <Boxes className="h-4 w-4" />
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-600">
                  {totalCatalogValue > 0 ? 'Catalog Retail Value' : 'Est. Market Value'}
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                  {unpricedItemsCount > 0 ? 'Priced only' : 'Live total'}
                </span>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-indigo-600 motion-safe:transition-colors" />
          </div>
          <div className="mt-3 text-2xl font-bold tabular-nums text-slate-900">
            {formatMoney(
              totalCatalogValue > 0 ? totalCatalogValue : totalMarketValue,
              currency,
            )}
          </div>
          <div className="mt-2 text-xs text-slate-500 tabular-nums">
            {workspace.inventoryItems.length} cards tracked ·{' '}
            {unpricedItemsCount > 0 ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onNavigate?.('inventory', {inventoryStatus: 'unpriced'});
                }}
                className="font-semibold text-amber-700 underline decoration-amber-300 underline-offset-2 hover:text-amber-800"
              >
                {unpricedItemsCount} unpriced
              </button>
            ) : (
              'Current stock'
            )}
          </div>
        </div>

        {/* KPI 4: Scanner Accuracy (Intake scans, — when 0 scans) */}
        <button
          type="button"
          onClick={() => onNavigate?.('scanning', {scanningNeedsReview: true})}
          className="group text-left rounded-2xl border border-slate-200 bg-white p-4 hover:border-amber-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  scanStats.total > 0
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                <Camera className="h-4 w-4" />
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-600">Scanner Accuracy</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                  Intake scans
                </span>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-amber-600 motion-safe:transition-colors" />
          </div>
          <div className="mt-3 text-2xl font-bold tabular-nums text-slate-900">
            {scanStats.avgConfidence !== null ? `${scanStats.avgConfidence}%` : '—'}
          </div>
          <div className="mt-2 text-xs text-slate-500 tabular-nums">
            {scanStats.total === 0
              ? 'No scans yet · Open scanner'
              : `${scanStats.manualReview} flagged for review · ${scanStats.total} total scans`}
          </div>
        </button>
      </div>
      )}

      {/* 3. Balanced Overview Tab */}
      {activeTab === 'overview' && (
        <div className="animate-page-enter space-y-5">
          {!hasSalesInPeriod && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white border border-slate-200 text-slate-600">
                  <BarChart3 className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900">
                    No sales recorded in this period ({timeframeLabel})
                  </p>
                  <p className="text-xs text-slate-500">
                    Orders synced from your storefronts or counter checkout will populate these charts.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {timeframe !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setTimeframe('all')}
                    className="inline-flex min-h-[34px] items-center px-1.5 py-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline motion-safe:transition-colors whitespace-nowrap"
                  >
                    View All Time
                  </button>
                )}
                {readyToListCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigate?.('listings')}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors whitespace-nowrap"
                  >
                    <span>Publish Ready Listings ({readyToListCount})</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {hasSalesInPeriod && (
            <>
          {/* Row 1: 65% Sales & Profit Trend / 35% Sales by Channel */}
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] gap-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Sales &amp; Profit Trend ({timeframeLabel})
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Gross sales versus take-home profit after channel fees, shipping, and card cost.
                  </p>
                </div>
                {hasSalesInPeriod && (
                  <div className="flex items-center gap-3 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm bg-blue-600" />
                      <span>Gross Sales</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm bg-emerald-600" />
                      <span>Take-Home Profit</span>
                    </span>
                  </div>
                )}
              </div>

              {salesTimelineData.length === 0 ||
              salesTimelineData.every(
                (d) => d.grossSales === 0 && d.takeHomeProfit === 0,
              ) ? (
                <div className="flex items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-6 text-center text-xs text-slate-500">
                  Daily sales and take-home profit will chart here once orders arrive.
                </div>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={salesTimelineData}
                      margin={{top: 10, right: 14, left: 4, bottom: 4}}
                    >
                      <defs>
                        <linearGradient id="analyticsSalesGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#2563EB" stopOpacity={0.18} />
                          <stop offset="95%" stopColor="#2563EB" stopOpacity={0.01} />
                        </linearGradient>
                        <linearGradient id="analyticsProfitGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#059669" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tick={{fontSize: 11, fill: '#64748B'}}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        width={60}
                        tickFormatter={(v) => formatCompactAxisTick(Number(v), currency)}
                        tick={{fontSize: 11, fill: '#64748B'}}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                            allowEscapeViewBox={{x: false, y: false}}
                            wrapperStyle={{zIndex: 40, maxWidth: 'calc(100vw - 2rem)'}}
                            content={<RichTooltip currency={currency} />}
                          />
                      <Area
                        type="monotone"
                        dataKey="grossSales"
                        name="Gross Sales"
                        stroke="#2563EB"
                        strokeWidth={2}
                        fill="url(#analyticsSalesGrad)"
                      />
                      <Area
                        type="monotone"
                        dataKey="takeHomeProfit"
                        name="Take-Home Profit"
                        stroke="#059669"
                        strokeWidth={2.25}
                        fill="url(#analyticsProfitGrad)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Sales by Channel ({timeframeLabel})
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Revenue split across online storefronts and in-store orders.
                  </p>
                </div>
                {activeRevenueChannels.length > 0 && (
                  <div
                    role="tablist"
                    aria-label="Channel chart type"
                    className="relative grid grid-cols-2 rounded-full bg-slate-100 p-1 shrink-0"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/2)] rounded-full bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
                      style={{transform: `translateX(${channelChartType === 'donut' ? 0 : 100}%)`}}
                    />
                    <button
                      type="button"
                      role="tab"
                      aria-selected={channelChartType === 'donut'}
                      onClick={() => setChannelChartType('donut')}
                      className={`relative z-10 min-h-[28px] px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                        channelChartType === 'donut' ? 'text-slate-900' : 'text-slate-600'
                      }`}
                    >
                      Donut
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={channelChartType === 'line'}
                      onClick={() => setChannelChartType('line')}
                      className={`relative z-10 min-h-[28px] px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                        channelChartType === 'line' ? 'text-slate-900' : 'text-slate-600'
                      }`}
                    >
                      Line
                    </button>
                  </div>
                )}
              </div>

              {activeRevenueChannels.length === 0 ? (
                <div className="flex items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-6 text-center text-xs text-slate-500">
                  Channel revenue breakdown will appear after your first order.
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="h-44 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      {channelChartType === 'donut' ? (
                        <PieChart>
                          <Pie
                            data={activeRevenueChannels}
                            dataKey="revenue"
                            nameKey="platform"
                            cx="50%"
                            cy="50%"
                            innerRadius={46}
                            outerRadius={72}
                            paddingAngle={2}
                          >
                            {activeRevenueChannels.map((entry) => (
                              <Cell
                                key={entry.platformKey}
                                fill={entry.color}
                                stroke="#ffffff"
                                strokeWidth={2}
                              />
                            ))}
                          </Pie>
                          <Tooltip
                            allowEscapeViewBox={{x: false, y: false}}
                            wrapperStyle={{zIndex: 40, maxWidth: 'calc(100vw - 2rem)'}}
                            content={
                              <RichTooltip currency={currency} totalForPct={salesMetrics.gross} />
                            }
                          />
                        </PieChart>
                      ) : (
                        <LineChart
                          data={channelTimelineData}
                          margin={{top: 8, right: 8, left: -12, bottom: 0}}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                          <XAxis
                            dataKey="date"
                            tick={{fontSize: 11, fill: '#64748b'}}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            tick={{fontSize: 11, fill: '#64748b'}}
                            axisLine={false}
                            tickLine={false}
                            tickFormatter={(v) => formatMoney(Number(v), currency) ?? ''}
                          />
                          <Tooltip
                            allowEscapeViewBox={{x: false, y: false}}
                            wrapperStyle={{zIndex: 40, maxWidth: 'calc(100vw - 2rem)'}}
                            content={<RichTooltip currency={currency} />}
                          />
                          {activeRevenueChannels.map((ch) => (
                            <Line
                              key={ch.platformKey}
                              type="monotone"
                              dataKey={ch.platformKey}
                              name={ch.platform}
                              stroke={ch.color}
                              strokeWidth={2}
                              dot={{r: 3}}
                              activeDot={{r: 5}}
                            />
                          ))}
                        </LineChart>
                      )}
                    </ResponsiveContainer>
                  </div>

                  <div className="space-y-1.5">
                    {channelBreakdownData.map((ch) => {
                      const sharePct =
                        salesMetrics.gross > 0
                          ? Math.round((ch.revenue / salesMetrics.gross) * 100)
                          : 0;
                      return (
                        <div
                          key={ch.platformKey}
                          className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{backgroundColor: ch.color}}
                            />
                            <span className="font-medium text-slate-800">{ch.platform}</span>
                          </span>
                          <span className="flex items-center gap-2 tabular-nums shrink-0">
                            <span className="font-semibold text-slate-900">
                              {formatMoney(ch.revenue, currency)}
                            </span>
                            <span className="text-slate-500">({sharePct}%)</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Row 2: Sales & Profit by Game */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Sales &amp; Profit by Game ({timeframeLabel})
                  </h3>
                  {salesByGameData.length > 0 && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-emerald-700">
                      Top: {salesByGameData[0].shortName} ({formatMoney(salesByGameData[0].totalSales, currency)})
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sold revenue and take-home profit by card game. Click any bar to view that game&apos;s inventory.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SeriesLegendButton
                  label="Total Sales"
                  color="#059669"
                  active={showGameSalesSeries}
                  onClick={() => setShowGameSalesSeries((v) => !v)}
                />
                <SeriesLegendButton
                  label="Take-Home Profit"
                  color="#334155"
                  active={showGameProfitSeries}
                  onClick={() => setShowGameProfitSeries((v) => !v)}
                />
              </div>
            </div>

            {salesByGameData.length === 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-5 text-center text-xs text-slate-500">
                <span>
                  Game-level sales and take-home profit will appear once paid orders are recorded.
                </span>
                {timeframe !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setTimeframe('all')}
                    className="font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2"
                  >
                    View All Time
                  </button>
                )}
              </div>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={salesByGameData}
                    margin={{top: 10, right: 16, left: 12, bottom: 28}}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="shortName"
                      interval={0}
                      angle={-20}
                      textAnchor="end"
                      height={54}
                      tick={{fontSize: 12, fill: '#475569'}}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      width={76}
                      tickFormatter={(v: number) => formatMoney(v, currency) ?? `$${v}`}
                      tick={{fontSize: 12, fill: '#475569'}}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      allowEscapeViewBox={{x: false, y: false}}
                      wrapperStyle={{zIndex: 40, maxWidth: 'calc(100vw - 2rem)'}}
                      content={
                        <RichTooltip currency={currency} totalForPct={salesMetrics.gross} />
                      }
                    />
                    {showGameSalesSeries && (
                      <Bar
                        dataKey="totalSales"
                        name="Total Sales"
                        fill="#059669"
                        radius={[6, 6, 0, 0]}
                        className="cursor-pointer"
                        onClick={(_data, index) => {
                          const item = salesByGameData[index];
                          if (item?.category) {
                            onNavigate?.('inventory', {inventoryCategory: item.category});
                          }
                        }}
                      />
                    )}
                    {showGameProfitSeries && (
                      <Bar
                        dataKey="netProfit"
                        name="Take-Home Profit"
                        fill="#334155"
                        radius={[6, 6, 0, 0]}
                        className="cursor-pointer"
                        onClick={(_data, index) => {
                          const item = salesByGameData[index];
                          if (item?.category) {
                            onNavigate?.('inventory', {inventoryCategory: item.category});
                          }
                        }}
                      />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
            </>
          )}

          {/* Row 3: Top Movers & Stock Health (50% / 50%) */}
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            {/* Top 5 Cards */}
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Top 5 Cards</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {topMovers.mode === 'sold_profit'
                      ? `Highest-profit sold cards (${timeframeLabel})`
                      : topCardMetric === 'market'
                        ? 'Highest market value cards currently in stock'
                        : 'Highest list price cards currently in stock'}
                  </p>
                </div>
                {topMovers.mode === 'sold_profit' ? (
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                    By Sold Profit
                  </span>
                ) : (
                  <div
                    role="tablist"
                    aria-label="Top 5 Cards value metric"
                    className="inline-flex rounded-lg bg-slate-100 p-0.5"
                  >
                    {(
                      [
                        {id: 'market', label: 'Market Value'},
                        {id: 'list', label: 'List Price'},
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="tab"
                        aria-selected={topCardMetric === opt.id}
                        onClick={() => setTopCardMetric(opt.id)}
                        className={`min-h-[32px] rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap motion-safe:transition-colors ${
                          topCardMetric === opt.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {topMoverRows.length === 0 ? (
                <div className="p-5 flex-1 flex">
                  <AnalyticsEmptyCard
                    icon={ScanLine}
                    title="No cards to rank yet"
                    description="Add or scan your first singles to surface your highest-value and top-earning cards."
                    actionLabel="Start Scanning"
                    onAction={() => onNavigate?.('scanning')}
                  />
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {topMoverRows.map((card, idx) => (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => onNavigate?.('inventory', {inventoryCategory: card.category})}
                      className="w-full flex items-center justify-between gap-3 px-5 py-3 text-left hover:bg-slate-50/80 motion-safe:transition-colors motion-safe:duration-150"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="relative shrink-0">
                          <span className="absolute -left-1 -top-1 z-10 flex h-4 w-4 items-center justify-center rounded-full bg-slate-900 text-[9px] font-bold tabular-nums text-white">
                            {idx + 1}
                          </span>
                          <CardThumbnail
                            catalogImageUrl={card.item?.catalog_image_url}
                            listingImageUrl={card.item?.image_url}
                            watermarkedImageUrl={card.item?.watermarked_image_url}
                            scanImageUrl={card.item?.scan_image_url}
                            tcgplayerId={card.item?.tcgplayer_id}
                            listingImageSource={card.item?.listing_image_source}
                            listPrice={card.item?.list_price}
                            marketPrice={card.item?.market_price}
                            photoSourceThreshold={workspace.organization.settings?.photoSourceThreshold ?? 20}
                            watermarkEnabled={workspace.organization.settings?.watermarkEnabled ?? false}
                            alt={card.title}
                            size="sm"
                            placeholderLabel={card.category}
                          />
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900">{card.title}</div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {card.category} · {card.setLabel} · {card.units}{' '}
                            {card.units === 1 ? 'copy' : 'copies'}
                          </div>
                        </div>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="text-sm font-bold text-emerald-700">
                          {formatMoney(card.metricAmount, currency)}
                        </div>
                        {card.secondaryLabel && (
                          <div className="text-[11px] text-slate-500">{card.secondaryLabel}</div>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Stock Age Breakdown */}
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Stock Age Breakdown</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Spot slow-moving singles early and refresh pricing in Cleanup.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate?.('action_center', {tab: 'cleanup'})}
                  className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
                >
                  <span>Open Cleanup</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {stockAge.totalUnits === 0 ? (
                <div className="p-5 flex-1 flex">
                  <AnalyticsEmptyCard
                    icon={Boxes}
                    title="No active stock in bins"
                    description="Once cards are in stock, you can track how long they sit before repricing or bundling."
                    actionLabel="Start Scanning"
                    onAction={() => onNavigate?.('scanning')}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onNavigate?.('action_center', {tab: 'cleanup'})}
                  className="p-5 text-left hover:bg-slate-50/50 motion-safe:transition-colors motion-safe:duration-150 flex flex-col gap-3"
                >
                  <div>
                    <div className="flex items-center justify-between text-xs text-slate-600 mb-2 tabular-nums">
                      <span>{stockAge.totalUnits.toLocaleString('en-US')} active copies</span>
                      <span className="font-semibold text-slate-900">
                        {formatMoney(stockAge.totalValue, currency)}{' '}
                        <span className="font-normal text-slate-500">(priced)</span>
                      </span>
                    </div>
                    <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                      {stockAge.buckets.map((bucket) =>
                        bucket.sharePct > 0 ? (
                          <div
                            key={bucket.id}
                            className={`h-full ${bucket.colorClass}`}
                            style={{width: `${bucket.sharePct}%`}}
                            title={`${bucket.label}: ${bucket.units} copies`}
                          />
                        ) : null,
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
                    {stockAge.buckets.map((bucket) => (
                      <div key={bucket.id} className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{backgroundColor: bucket.dotColor}}
                          />
                          <span className="truncate">{bucket.label}</span>
                        </div>
                        <div className="mt-1 text-sm font-bold tabular-nums text-slate-900">
                          {bucket.units} {bucket.units === 1 ? 'copy' : 'copies'}
                        </div>
                        <div className="text-[11px] tabular-nums text-slate-500">
                          {formatMoney(bucket.value, currency)}
                        </div>
                      </div>
                    ))}
                  </div>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 4a. Dedicated Sales & Profit Reporting View */}
      {activeTab === 'sales_profit' && (
        <div className="animate-page-enter space-y-6">
          {/* Controls Strip: Compare to Previous Period + Channel Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  {id: 'all', label: 'All Channels'},
                  {id: 'ebay', label: 'eBay'},
                  {id: 'shopify', label: 'Shopify'},
                  {id: 'square', label: 'Square'},
                  {id: 'wix', label: 'Wix'},
                  {id: 'manual', label: 'In-Store'},
                ] as const
              ).map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setSalesChannelFilter(ch.id)}
                  className={`inline-flex min-h-[36px] items-center rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                    salesChannelFilter === ch.id
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {ch.label}
                </button>
              ))}
            </div>

            {timeframe !== 'all' && (
              <label className="inline-flex min-h-[36px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={comparePrevious}
                  onChange={(e) => setComparePrevious(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span>Compare to Previous Period</span>
              </label>
            )}
          </div>

          {salesAndProfitReport.orderCount === 0 ? (
            <div className="rounded-2xl border border-slate-200/80 bg-white p-10 text-center shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3">
              <div className="text-sm font-semibold text-slate-900">
                No sales recorded in {timeframeLabel}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                No paid orders matched this window yet. Recorded or synced sales will appear here automatically.
              </p>
              {timeframe !== '30d' && (
                <button
                  type="button"
                  onClick={() => setTimeframe('30d')}
                  className="inline-flex min-h-[40px] items-center rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  Switch to 30D
                </button>
              )}
            </div>
          ) : (
            <>
              {/* 6-Card Sales & Profit KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-6 gap-3.5">
                {[
                  {
                    label: 'Total Sales',
                    value: formatMoney(salesAndProfitReport.totalSales, currency) ?? '—',
                    sub: `${salesAndProfitReport.orderCount} ${salesAndProfitReport.orderCount === 1 ? 'order' : 'orders'}`,
                    tip: 'Gross item revenue in store base currency (excluding sales tax), using saved FX snapshots.',
                    delta: salesAndProfitReport.deltas?.totalSalesPct ?? null,
                    tone: 'text-slate-900',
                  },
                  {
                    label: 'Cards Sold',
                    value: salesAndProfitReport.cardsSold.toLocaleString(),
                    sub: `across ${salesAndProfitReport.orderCount} ${salesAndProfitReport.orderCount === 1 ? 'order' : 'orders'}`,
                    tip: 'Total card units sold across paid/completed orders in this window.',
                    delta: salesAndProfitReport.deltas?.cardsSoldPct ?? null,
                    tone: 'text-slate-900',
                  },
                  {
                    label: 'Average Order Value',
                    value:
                      salesAndProfitReport.aov !== null
                        ? (formatMoney(salesAndProfitReport.aov, currency) ?? '—')
                        : '—',
                    sub: 'Total Sales ÷ Orders',
                    tip: 'Average revenue per order (excluding sales tax).',
                    delta: salesAndProfitReport.deltas?.aovPct ?? null,
                    tone: 'text-slate-900',
                  },
                  {
                    label: 'Marketplace Fees',
                    value: formatMoney(salesAndProfitReport.marketplaceFees, currency) ?? '—',
                    sub:
                      salesAndProfitReport.effectiveFeePct !== null
                        ? `${salesAndProfitReport.effectiveFeePct}% of sales`
                        : '—',
                    tip: 'Platform commissions and payment processing fees.',
                    delta: salesAndProfitReport.deltas?.feesPct ?? null,
                    tone: 'text-slate-900',
                  },
                  {
                    label: 'Net Profit',
                    value: formatMoney(salesAndProfitReport.netProfit, currency) ?? '—',
                    sub: 'After COGS, fees & shipping',
                    tip: 'Total Sales minus COGS, Marketplace Fees, and Shipping/Packaging costs.',
                    delta: salesAndProfitReport.deltas?.netProfitPct ?? null,
                    tone:
                      salesAndProfitReport.netProfit >= 0
                        ? 'text-emerald-700'
                        : 'text-red-600',
                  },
                  {
                    label: 'Profit Margin',
                    value:
                      salesAndProfitReport.marginPct !== null
                        ? `${salesAndProfitReport.marginPct}%`
                        : '—',
                    sub:
                      salesAndProfitReport.missingCostCount > 0
                        ? `Estimated — ${salesAndProfitReport.missingCostCount} missing cost`
                        : 'Net Profit ÷ Total Sales',
                    tip: 'Percentage of Total Sales kept as Net Profit.',
                    delta: salesAndProfitReport.deltas?.marginPts ?? null,
                    isPts: true,
                    tone:
                      (salesAndProfitReport.marginPct ?? 0) >= 0
                        ? 'text-emerald-700'
                        : 'text-red-600',
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    title={kpi.tip}
                    className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-600">{kpi.label}</span>
                      {kpi.delta !== null && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                            kpi.delta >= 0
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {kpi.delta >= 0 ? `+${kpi.delta}` : kpi.delta}
                          {kpi.isPts ? ' pts' : '%'}
                        </span>
                      )}
                    </div>
                    <div className={`text-xl font-bold tabular-nums ${kpi.tone}`}>
                      {kpi.value}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">{kpi.sub}</div>
                  </div>
                ))}
              </div>

              {/* Band 2 — Whole-Period Performance (8 / 4 Split) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {/* Left (8): Sales & Profit Over Time */}
                <div className="lg:col-span-8 h-full rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] flex flex-col justify-between gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Sales &amp; Profit Over Time ({timeframeLabel})
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {salesAndProfitReport.granularity === 'day' ? 'Daily' : 'Weekly'} Total Sales vs. Net Profit.
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-full bg-slate-100 p-1">
                      {(['area', 'line', 'bar'] as const).map((kind) => (
                        <button
                          key={kind}
                          type="button"
                          onClick={() => setSalesChartKindOverride(kind)}
                          className={`rounded-full px-3 py-1 text-xs font-semibold capitalize motion-safe:transition-colors ${
                            effectiveSalesChartKind === kind
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {kind}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      {effectiveSalesChartKind === 'area' ? (
                        <AreaChart
                          data={salesAndProfitReport.timeline}
                          margin={{top: 10, right: 16, left: 10, bottom: 16}}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                          <XAxis dataKey="date" tick={{fontSize: 12, fill: '#475569'}} />
                          <YAxis
                            width={68}
                            tickFormatter={(v) => formatCompactAxisTick(Number(v), currency)}
                            tick={{fontSize: 12, fill: '#475569'}}
                          />
                          <Tooltip
                            allowEscapeViewBox={{x: false, y: false}}
                            wrapperStyle={{zIndex: 40, maxWidth: 'calc(100vw - 2rem)'}}
                            content={<RichTooltip currency={currency} />}
                          />
                          <Area
                            type="monotone"
                            dataKey="totalSales"
                            name="Total Sales"
                            stroke="#059669"
                            strokeWidth={2}
                            fill="#D1FAE5"
                          />
                          <Area
                            type="monotone"
                            dataKey="netProfit"
                            name="Net Profit"
                            stroke="#0F172A"
                            strokeWidth={2}
                            fill="#E2E8F0"
                          />
                        </AreaChart>
                      ) : effectiveSalesChartKind === 'line' ? (
                        <LineChart
                          data={salesAndProfitReport.timeline}
                          margin={{top: 10, right: 16, left: 10, bottom: 16}}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                          <XAxis dataKey="date" tick={{fontSize: 12, fill: '#475569'}} />
                          <YAxis
                            width={68}
                            tickFormatter={(v) => formatCompactAxisTick(Number(v), currency)}
                            tick={{fontSize: 12, fill: '#475569'}}
                          />
                          <Tooltip
                            allowEscapeViewBox={{x: false, y: false}}
                            wrapperStyle={{zIndex: 40, maxWidth: 'calc(100vw - 2rem)'}}
                            content={<RichTooltip currency={currency} />}
                          />
                          <Line
                            type="monotone"
                            dataKey="totalSales"
                            name="Total Sales"
                            stroke="#059669"
                            strokeWidth={2.5}
                            dot={{r: 3}}
                          />
                          <Line
                            type="monotone"
                            dataKey="netProfit"
                            name="Net Profit"
                            stroke="#0F172A"
                            strokeWidth={2.5}
                            dot={{r: 3}}
                          />
                        </LineChart>
                      ) : (
                        <BarChart
                          data={salesAndProfitReport.timeline}
                          margin={{top: 10, right: 16, left: 10, bottom: 16}}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                          <XAxis dataKey="date" tick={{fontSize: 12, fill: '#475569'}} />
                          <YAxis
                            width={68}
                            tickFormatter={(v) => formatCompactAxisTick(Number(v), currency)}
                            tick={{fontSize: 12, fill: '#475569'}}
                          />
                          <Tooltip
                            allowEscapeViewBox={{x: false, y: false}}
                            wrapperStyle={{zIndex: 40, maxWidth: 'calc(100vw - 2rem)'}}
                            content={<RichTooltip currency={currency} />}
                          />
                          <Bar
                            dataKey="totalSales"
                            name="Total Sales"
                            fill="#059669"
                            radius={[5, 5, 0, 0]}
                          />
                          <Bar
                            dataKey="netProfit"
                            name="Net Profit"
                            fill="#0F172A"
                            radius={[5, 5, 0, 0]}
                          />
                        </BarChart>
                      )}
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Right (4): Period Summary Breakdown (Receipt-Style Waterfall) */}
                <div className="lg:col-span-4 h-full rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] flex flex-col justify-between space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Period Summary Breakdown
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      How gross sales convert into take-home profit.
                    </p>
                  </div>

                  <div className="divide-y divide-slate-100 text-xs tabular-nums">
                    <div className="flex items-center justify-between py-2.5">
                      <span className="font-medium text-slate-700">Total Sales (Items)</span>
                      <span className="font-semibold text-slate-900">
                        {formatMoney(salesAndProfitReport.totalSales, currency)}
                      </span>
                    </div>
                    {salesAndProfitReport.shippingCollected > 0 && (
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600">+ Shipping Collected</span>
                        <span className="text-slate-700">
                          {formatMoney(salesAndProfitReport.shippingCollected, currency)}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between py-2.5">
                      <span className="text-slate-600">− Marketplace &amp; Processing Fees</span>
                      <span className="text-amber-800">
                        − {formatMoney(salesAndProfitReport.marketplaceFees, currency)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2.5">
                      <span className="text-slate-600">− Shipping Labels &amp; Packaging</span>
                      <span className="text-slate-700">
                        − {formatMoney(salesAndProfitReport.shippingAndPackaging, currency)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2.5">
                      <span className="text-slate-600">− Cost of Goods Sold (COGS)</span>
                      <span className="text-slate-700">
                        − {formatMoney(salesAndProfitReport.cogs, currency)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-3 pb-1 text-sm font-bold">
                      <span className="text-slate-900">= Net Take-Home Profit</span>
                      <span
                        className={
                          salesAndProfitReport.netProfit >= 0
                            ? 'text-emerald-700'
                            : 'text-red-600'
                        }
                      >
                        {formatMoney(salesAndProfitReport.netProfit, currency)}
                        {salesAndProfitReport.marginPct !== null && (
                          <span className="ml-1.5 text-xs font-semibold">
                            ({salesAndProfitReport.marginPct}%)
                          </span>
                        )}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-50 px-3.5 py-2 text-[11px] text-slate-500 tabular-nums">
                    Sales Tax Collected (excluded from revenue):{' '}
                    <strong className="text-slate-700">
                      {formatMoney(salesAndProfitReport.salesTaxCollected, currency)}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Band 3 — Channel Performance (6 / 6 Split) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {/* Left (6): Sales & Fees by Channel */}
                <div className="lg:col-span-6 h-full rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          Sales &amp; Fees by Channel ({timeframeLabel})
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Values in {currencySymbolLabel} · Click a legend pill to toggle series
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setHideZeroChannels((v) => !v)}
                        className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold motion-safe:transition-colors whitespace-nowrap ${
                          hideZeroChannels
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <span>{hideZeroChannels ? 'Showing active only' : 'Hide $0 channels'}</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SeriesLegendButton
                        label="Sales Revenue"
                        color="#2563EB"
                        active={showChannelRevenue}
                        onClick={() => setShowChannelRevenue((v) => !v)}
                      />
                      <SeriesLegendButton
                        label="Selling Fees"
                        color="#D97706"
                        active={showChannelFees}
                        onClick={() => setShowChannelFees((v) => !v)}
                      />
                      <SeriesLegendButton
                        label="Net After Fees"
                        color="#059669"
                        active={showChannelNet}
                        onClick={() => setShowChannelNet((v) => !v)}
                      />
                    </div>
                  </div>

                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={visibleMarketplacesChartRows}
                        margin={{top: 10, right: 12, left: 8, bottom: 8}}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                        <XAxis
                          dataKey="platform"
                          interval={0}
                          tick={{fontSize: 11, fill: '#475569'}}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          width={64}
                          tickFormatter={(v) => formatCompactAxisTick(Number(v), currency)}
                          tick={{fontSize: 11, fill: '#475569'}}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          content={({active, payload}) => {
                            if (!active || !payload || payload.length === 0) return null;
                            const row = payload[0]?.payload as (typeof marketplacesChannelRows)[number] | undefined;
                            if (!row) return null;
                            return (
                              <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs shadow-lg space-y-1.5 min-w-[200px]">
                                <div className="font-bold text-slate-900 flex items-center gap-1.5">
                                  <span
                                    className="h-2 w-2 rounded-full"
                                    style={{backgroundColor: row.color}}
                                  />
                                  <span>{row.platform}</span>
                                </div>
                                <div className="flex items-center justify-between gap-4 tabular-nums">
                                  <span className="text-slate-600">Sales Revenue</span>
                                  <span className="font-semibold text-slate-900">
                                    {formatMoney(row.revenue, currency)}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-4 tabular-nums">
                                  <span className="text-slate-600">Selling Fees</span>
                                  <span className="font-semibold text-amber-700">
                                    {formatMoney(row.fees, currency)}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-4 tabular-nums">
                                  <span className="text-slate-600">Effective Fee %</span>
                                  <span className="font-semibold text-slate-800">
                                    {row.effFeePct !== null ? `${row.effFeePct.toFixed(1)}%` : '—'}
                                  </span>
                                </div>
                                <div className="border-t border-slate-100 pt-1 flex items-center justify-between gap-4 tabular-nums">
                                  <span className="font-semibold text-emerald-700">Net After Fees</span>
                                  <span className="font-bold text-emerald-700">
                                    {formatMoney(row.netAfterFees, currency)}
                                  </span>
                                </div>
                              </div>
                            );
                          }}
                        />
                        {showChannelRevenue && (
                          <Bar
                            dataKey="revenue"
                            name="Sales Revenue"
                            fill="#2563EB"
                            minPointSize={2}
                            radius={[5, 5, 0, 0]}
                          />
                        )}
                        {showChannelFees && (
                          <Bar
                            dataKey="fees"
                            name="Selling Fees"
                            fill="#D97706"
                            radius={[5, 5, 0, 0]}
                          />
                        )}
                        {showChannelNet && (
                          <Bar
                            dataKey="netAfterFees"
                            name="Net After Fees"
                            fill="#059669"
                            radius={[5, 5, 0, 0]}
                          />
                        )}
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Right (6): Marketplace Fees & Channel Breakdown */}
                <div className="lg:col-span-6 h-full rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden flex flex-col">
                  <div className="border-b border-slate-200 px-5 py-4">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Marketplace Fees &amp; Channel Breakdown
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Sorted by revenue · Sold items and fees for the selected period. Click any row to filter.
                    </p>
                  </div>

                  {/* Desktop Multi-Column Table */}
                  <div className="hidden md:block overflow-x-auto flex-1">
                    <table className="w-full text-left">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                        <tr>
                          <th className="px-4 py-2.5">Channel</th>
                          <th className="px-2.5 py-2.5 text-right">Orders</th>
                          <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Cards Sold</th>
                          <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Gross Sales</th>
                          <th className="px-2.5 py-2.5 text-right">Fees</th>
                          <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Net After Fees</th>
                          <th className="px-4 py-2.5 text-right">Share</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {marketplacesChannelRows.map((c) => {
                          const effFeeText =
                            c.effFeePct !== null ? `${c.effFeePct.toFixed(1)}%` : '—';
                          const isSelected = salesChannelFilter === c.platformKey;
                          const isZero = c.revenue <= 0;
                          return (
                            <tr
                              key={c.platformKey}
                              role="button"
                              tabIndex={0}
                              onClick={() =>
                                setSalesChannelFilter((prev) =>
                                  prev === c.platformKey ? 'all' : c.platformKey,
                                )
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSalesChannelFilter((prev) =>
                                    prev === c.platformKey ? 'all' : c.platformKey,
                                  );
                                }
                              }}
                              className={`cursor-pointer motion-safe:transition-colors ${
                                isSelected
                                  ? 'border-l-2 border-emerald-500 bg-emerald-50/40'
                                  : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="px-4 py-3 align-middle">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {c.platformKey === 'manual' ? (
                                    <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                                      In-Store
                                    </span>
                                  ) : (
                                    <MarketplaceChannelBadge
                                      platform={c.platformKey as MarketplacePlatform}
                                    />
                                  )}
                                  {c.failedSyncs > 0 && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onNavigate?.('marketplaces');
                                      }}
                                      className="inline-flex min-h-[26px] items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 motion-safe:transition-colors whitespace-nowrap"
                                    >
                                      {c.failedSyncs} needs attention →
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="px-2.5 py-3 text-right text-sm text-slate-700 align-middle">
                                {c.orders}
                              </td>
                              <td className="px-2.5 py-3 text-right text-sm text-slate-700 align-middle">
                                {c.cardsSold}
                              </td>
                              <td
                                className={`px-2.5 py-3 text-right text-sm font-semibold align-middle whitespace-nowrap ${
                                  isZero ? 'text-slate-400 font-normal' : 'text-slate-900'
                                }`}
                              >
                                {formatMoney(c.revenue, currency)}
                              </td>
                              <td className="px-2.5 py-3 text-right align-middle whitespace-nowrap">
                                <div
                                  className={`text-sm font-medium ${
                                    isZero ? 'text-slate-400' : 'text-slate-700'
                                  }`}
                                >
                                  {formatMoney(c.fees, currency)}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  Eff. Fee {effFeeText}
                                </div>
                              </td>
                              <td
                                className={`px-2.5 py-3 text-right text-sm font-semibold align-middle whitespace-nowrap ${
                                  c.netAfterFees > 0
                                    ? 'text-emerald-700'
                                    : isZero
                                      ? 'text-slate-400 font-normal'
                                      : 'text-red-600'
                                }`}
                              >
                                {formatMoney(c.netAfterFees, currency)}
                              </td>
                              <td className="px-4 py-3 text-right text-sm text-slate-600 align-middle">
                                {isZero ? '—' : `${c.sharePct}%`}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="bg-slate-50/80 border-t border-slate-200 font-semibold tabular-nums">
                        <tr>
                          <td className="px-4 py-3 text-sm text-slate-900">Total</td>
                          <td className="px-2.5 py-3 text-right text-sm text-slate-900">
                            {marketplacesTotals.orders}
                          </td>
                          <td className="px-2.5 py-3 text-right text-sm text-slate-900">
                            {marketplacesTotals.cardsSold}
                          </td>
                          <td className="px-2.5 py-3 text-right text-sm text-slate-900 whitespace-nowrap">
                            {formatMoney(marketplacesTotals.grossSales, currency)}
                          </td>
                          <td className="px-2.5 py-3 text-right whitespace-nowrap">
                            <div className="text-sm text-slate-800">
                              {formatMoney(marketplacesTotals.fees, currency)}
                            </div>
                            <div className="text-[11px] font-medium text-slate-500">
                              Eff. Fee{' '}
                              {marketplacesTotals.blendedEffFeePct !== null
                                ? `${marketplacesTotals.blendedEffFeePct.toFixed(1)}%`
                                : '—'}
                            </div>
                          </td>
                          <td
                            className={`px-2.5 py-3 text-right text-sm whitespace-nowrap ${
                              marketplacesTotals.netAfterFees > 0
                                ? 'text-emerald-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {formatMoney(marketplacesTotals.netAfterFees, currency)}
                          </td>
                          <td className="px-4 py-3 text-right text-sm text-slate-700">
                            {marketplacesTotals.grossSales > 0 ? '100%' : '—'}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>

                  {/* Mobile Stacked Fallback (< md) */}
                  <div className="md:hidden divide-y divide-slate-100 flex-1">
                    {marketplacesChannelRows.map((c) => {
                      const effFeeText =
                        c.effFeePct !== null ? `${c.effFeePct.toFixed(1)}%` : '—';
                      const isSelected = salesChannelFilter === c.platformKey;
                      const isZero = c.revenue <= 0;
                      return (
                        <div
                          key={c.platformKey}
                          role="button"
                          tabIndex={0}
                          onClick={() =>
                            setSalesChannelFilter((prev) =>
                              prev === c.platformKey ? 'all' : c.platformKey,
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSalesChannelFilter((prev) =>
                                prev === c.platformKey ? 'all' : c.platformKey,
                              );
                            }
                          }}
                          className={`px-4 py-3.5 space-y-2 cursor-pointer motion-safe:transition-colors ${
                            isSelected
                              ? 'border-l-2 border-emerald-500 bg-emerald-50/40'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {c.platformKey === 'manual' ? (
                                <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                                  In-Store
                                </span>
                              ) : (
                                <MarketplaceChannelBadge
                                  platform={c.platformKey as MarketplacePlatform}
                                />
                              )}
                              {c.failedSyncs > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onNavigate?.('marketplaces');
                                  }}
                                  className="inline-flex min-h-[28px] items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                                >
                                  {c.failedSyncs} needs attention →
                                </button>
                              )}
                            </div>
                            <span className="text-xs text-slate-500 tabular-nums">
                              {c.orders} {c.orders === 1 ? 'order' : 'orders'} · {c.cardsSold}{' '}
                              {c.cardsSold === 1 ? 'card' : 'cards'}
                              {!isZero ? ` · ${c.sharePct}%` : ''}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                            <div>
                              <div className="text-slate-500">Gross Sales</div>
                              <div
                                className={`text-sm font-semibold ${
                                  isZero ? 'text-slate-400 font-normal' : 'text-slate-900'
                                }`}
                              >
                                {formatMoney(c.revenue, currency)}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500">Fees ({effFeeText})</div>
                              <div
                                className={`text-sm font-medium ${
                                  isZero ? 'text-slate-400' : 'text-slate-700'
                                }`}
                              >
                                {formatMoney(c.fees, currency)}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-slate-500">Net After Fees</div>
                              <div
                                className={`text-sm font-semibold ${
                                  c.netAfterFees > 0
                                    ? 'text-emerald-700'
                                    : isZero
                                      ? 'text-slate-400 font-normal'
                                      : 'text-red-600'
                                }`}
                              >
                                {formatMoney(c.netAfterFees, currency)}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    <div className="bg-slate-50/80 px-4 py-3 space-y-1.5 tabular-nums">
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
                        <span>Total</span>
                        <span>
                          {marketplacesTotals.orders} orders · {marketplacesTotals.cardsSold} cards ·{' '}
                          {marketplacesTotals.grossSales > 0 ? '100%' : '—'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs font-semibold">
                        <div>
                          <div className="text-slate-500 font-normal">Gross</div>
                          <div className="text-sm text-slate-900">
                            {formatMoney(marketplacesTotals.grossSales, currency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500 font-normal">
                            Fees (
                            {marketplacesTotals.blendedEffFeePct !== null
                              ? `${marketplacesTotals.blendedEffFeePct.toFixed(1)}%`
                              : '—'}
                            )
                          </div>
                          <div className="text-sm text-slate-800">
                            {formatMoney(marketplacesTotals.fees, currency)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-slate-500 font-normal">Net</div>
                          <div
                            className={`text-sm ${
                              marketplacesTotals.netAfterFees > 0
                                ? 'text-emerald-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {formatMoney(marketplacesTotals.netAfterFees, currency)}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Band 4 — Product & Value Mix (7 / 5 Split) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {/* Left (7): Top Selling Cards */}
                <div className="lg:col-span-7 h-full rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden flex flex-col">
                  <div className="border-b border-slate-200 px-5 py-4">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Top Selling Cards ({timeframeLabel})
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Highest net profit cards sold in this period.
                    </p>
                  </div>
                  <AnalyticsResponsiveTable
                    rows={salesAndProfitReport.topSellingCards}
                    getRowKey={(card) => card.id}
                    emptyTitle="No sold card line items in this period."
                    columns={[
                      {id: 'title', label: 'Card Name', sortValue: (card) => card.title, renderDesktop: (card) => <span className="font-semibold">{card.title}</span>},
                      {id: 'game', label: 'Game', sortValue: (card) => card.category, renderDesktop: (card) => abbreviateCategory(card.category)},
                      {id: 'lang', label: 'Lang / Finish', sortValue: (card) => card.finish, renderDesktop: (card) => {
                        const isNonEn = normalizeLanguage(card.language) !== 'EN';
                        return (
                          <div className="inline-flex items-center gap-1.5">
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] ${isNonEn ? 'border-amber-200 bg-amber-50 font-bold text-amber-800' : 'border-slate-200 bg-slate-50 font-semibold text-slate-600'}`}>
                              {getLanguageShortBadge(card.language)}
                            </span>
                            <FinishBadge finish={card.finish} />
                          </div>
                        );
                      }},
                      {id: 'qty', label: 'Qty Sold', align: 'right', sortValue: (card) => card.qtySold, renderDesktop: (card) => <span className="font-semibold text-slate-700">{card.qtySold}</span>},
                      {id: 'sales', label: 'Total Sales', align: 'right', sortValue: (card) => card.totalSales, renderDesktop: (card) => formatMoney(card.totalSales, currency)},
                      {id: 'profit', label: 'Net Profit', align: 'right', sortValue: (card) => card.netProfit, renderDesktop: (card) => <span className="font-bold text-emerald-700">{formatMoney(card.netProfit, currency)}</span>},
                    ]}
                    renderMobileRow={(card) => {
                      const isNonEn = normalizeLanguage(card.language) !== 'EN';
                      return (
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="min-w-0 truncate text-sm font-semibold text-slate-900">{card.title}</span>
                            <span className="shrink-0 text-sm font-semibold tabular-nums text-emerald-700">{formatMoney(card.netProfit, currency)}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                            <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-700">{abbreviateCategory(card.category)}</span>
                            <span className={`rounded-md border px-1.5 py-0.5 font-semibold ${isNonEn ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-slate-200 bg-white text-slate-600'}`}>{getLanguageShortBadge(card.language)}</span>
                            <FinishBadge finish={card.finish} />
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-slate-500">
                            <span>×{card.qtySold} sold</span>
                            <span>Sales {formatMoney(card.totalSales, currency)}</span>
                          </div>
                        </div>
                      );
                    }}
                  />
                </div>

                {/* Right (5): Sales by Card Value Buckets */}
                <div className="lg:col-span-5 h-full rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden flex flex-col">
                  <div className="border-b border-slate-200 px-5 py-4">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Sales by Card Value ({timeframeLabel})
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Sold cards grouped by unit selling price tier.
                    </p>
                  </div>
                  <AnalyticsResponsiveTable
                    rows={salesAndProfitReport.salesByValueBuckets}
                    getRowKey={(bucket) => bucket.id}
                    emptyTitle="No sales in this period."
                    columns={[
                      {id: 'label', label: 'Value Tier', sortValue: (b) => b.label, renderDesktop: (b) => <span className="font-semibold">{b.label}</span>},
                      {id: 'cards', label: 'Cards Sold', align: 'right', sortValue: (b) => b.cardsSold, renderDesktop: (b) => b.cardsSold},
                      {id: 'sales', label: 'Total Sales', align: 'right', sortValue: (b) => b.totalSales, renderDesktop: (b) => <span className="font-semibold">{formatMoney(b.totalSales, currency)}</span>},
                      {id: 'profit', label: 'Net Profit', align: 'right', sortValue: (b) => b.netProfit, renderDesktop: (b) => <span className={b.netProfit >= 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}>{formatMoney(b.netProfit, currency)}</span>},
                      {id: 'share', label: 'Share', align: 'right', sortValue: (b) => b.sharePct, renderDesktop: (b) => <div className="inline-flex items-center justify-end gap-1.5"><div className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-600" style={{width: `${Math.min(100, b.sharePct)}%`}} /></div><span className="w-8 text-right">{b.sharePct}%</span></div>},
                    ]}
                    renderMobileRow={(bucket) => (
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <span className="min-w-0 truncate text-sm font-semibold text-slate-900">{bucket.label}</span>
                          <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{formatMoney(bucket.totalSales, currency)}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                          <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-700">{bucket.cardsSold} sold</span>
                          <span className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-semibold text-slate-700">{bucket.sharePct}% share</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span className={bucket.netProfit >= 0 ? 'font-medium text-emerald-700' : 'font-medium text-red-600'}>{formatMoney(bucket.netProfit, currency)}</span>
                          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-600" style={{width: `${Math.min(100, bucket.sharePct)}%`}} /></div>
                        </div>
                      </div>
                    )}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* 4b. Inventory Tab */}
      {activeTab === 'inventory' && (
        <div className="animate-page-enter space-y-6">
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Inventory Value by Card Game
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Compare how much capital you have invested versus current retail value across each game. Click any row to filter Inventory.
              </p>
            </div>
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-emerald-700">
              Potential profit: {formatMoney(unrealizedMargin, currency)}
            </span>
          </div>

          {categoryValuationData.length === 0 ? (
            <div className="p-5">
              <AnalyticsEmptyCard
                icon={Boxes}
                title="No inventory tracked yet"
                description="Add or scan your first cards to see retail value, cost basis, and share by game."
                actionLabel="Start Scanning"
                onAction={() => onNavigate?.('scanning')}
              />
            </div>
          ) : (
            <AnalyticsResponsiveTable
              rows={categoryValuationData}
              getRowKey={(row) => row.category}
              onRowClick={(row) => onNavigate?.('inventory', {inventoryCategory: row.category})}
              emptyTitle="No inventory tracked yet."
              columns={[
                {id: 'category', label: 'Card Game', sortValue: (row) => row.category, renderDesktop: (row) => row.category},
                {id: 'skus', label: 'Unique Cards', align: 'right', sortValue: (row) => row.skus, renderDesktop: (row) => row.skus},
                {id: 'units', label: 'Total Copies', align: 'right', sortValue: (row) => row.units, renderDesktop: (row) => row.units},
                {id: 'cost', label: 'Cost Basis', align: 'right', sortValue: (row) => row.cost, renderDesktop: (row) => (
                  <div className="inline-flex items-center justify-end gap-1.5">
                    {row.cost <= 0 && row.units > 0 && <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Missing Cost</span>}
                    <span>{formatMoney(row.cost, currency)}</span>
                  </div>
                )},
                {id: 'potential', label: 'Potential Profit', align: 'right', sortValue: (row) => row.value - row.cost, renderDesktop: (row) => <span className="font-medium text-emerald-700">{formatMoney(roundMoney(row.value - row.cost), currency)}</span>},
                {id: 'share', label: 'Share', align: 'right', sortValue: (row) => (totalCatalogValue > 0 ? row.value / totalCatalogValue : 0), renderDesktop: (row) => <>{totalCatalogValue > 0 ? Math.round((row.value / totalCatalogValue) * 100) : 0}%</>},
                {id: 'value', label: 'Total Retail Value', align: 'right', sortValue: (row) => row.value, renderDesktop: (row) => (
                  <div className="inline-flex items-center justify-end gap-1.5">
                    {row.value <= 0 && row.cost > 0 && <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Check Pricing</span>}
                    <span className="font-semibold">{formatMoney(row.value, currency)}</span>
                  </div>
                )},
              ]}
              renderMobileRow={(row) => {
                const share = totalCatalogValue > 0 ? Math.round((row.value / totalCatalogValue) * 100) : 0;
                const potential = roundMoney(row.value - row.cost);
                return (
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate text-sm font-semibold text-slate-900">{row.category}</span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{formatMoney(row.value, currency)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                      <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-semibold text-slate-700">{row.skus} unique</span>
                      <span className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-semibold text-slate-700">{row.units} copies</span>
                      <span className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-semibold text-slate-700">{share}% share</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-slate-500">
                      <span>Cost {formatMoney(row.cost, currency)}</span>
                      <span className="font-medium text-emerald-700">Profit {formatMoney(potential, currency)}</span>
                    </div>
                  </div>
                );
              }}
            />
          )}
        </div>

        {/* Stock Age Breakdown & Inventory by Location */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Stock Age Breakdown</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Click 90d+ Aging to review slow-moving cards in Cleanup.
              </p>
            </div>
            <div className="space-y-2.5">
              {stockAge.buckets.map((b) => {
                const isAging = b.id === '90_plus';
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onNavigate?.('action_center', {tab: 'cleanup'})}
                    className={`w-full text-left rounded-xl border px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 motion-safe:transition-colors ${
                      isAging && b.count > 0
                        ? 'border-amber-200 bg-amber-50/40'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <span className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{backgroundColor: b.dotColor}}
                      />
                      <span>{b.label}</span>
                    </span>
                    <span className="text-xs tabular-nums text-slate-700">
                      <strong>{b.count}</strong> cards ({b.units} copies) ·{' '}
                      <strong>{formatMoney(b.value, currency)}</strong>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-semibold text-slate-900">Inventory by Location</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Unique cards, copies, and retail value per storage box or cabinet.
              </p>
            </div>
            <div className="divide-y divide-slate-100">
              {workspace.storageLocations.map((loc) => {
                const locItems = workspace.inventoryItems.filter(
                  (i) => i.location_id === loc.id && !i.deleted_at,
                );
                const copies = locItems.reduce((s, i) => s + i.quantity, 0);
                const val = roundMoney(
                  locItems.reduce((s, i) => s + i.quantity * i.list_price, 0),
                );
                return (
                  <div
                    key={loc.id}
                    className="flex items-center justify-between gap-3 px-5 py-3 text-xs tabular-nums"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">{loc.name}</div>
                      <div className="text-slate-500">
                        Prefix {loc.prefix} · {locItems.length} cards · {copies} copies
                      </div>
                    </div>
                    <div className="font-semibold text-slate-900">
                      {formatMoney(val, currency)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        </div>
      )}

      {/* 4c. Scanning Tab */}
      {activeTab === 'scanning' && (
        <div className="animate-page-enter space-y-6">
          {/* Scanning KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="text-xs font-semibold text-slate-500">Pass 1 vs. Pass 2 Split</div>
              <div className="mt-1.5 text-xl font-bold tabular-nums text-slate-900">
                {scanStats.total > 0
                  ? `${Math.max(0, scanStats.total - scanStats.manualReview)} / ${scanStats.manualReview}`
                  : '—'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Fast Pass 1 vs. Escalated</div>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="text-xs font-semibold text-slate-500">Finish / Language Review Rate</div>
              <div className="mt-1.5 text-xl font-bold tabular-nums text-amber-700">
                {scanStats.total > 0
                  ? `${Math.round((scanStats.manualReview / scanStats.total) * 100)}%`
                  : '—'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {scanStats.manualReview} flagged for review
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="text-xs font-semibold text-slate-500">Dismissed / Skipped</div>
              <div className="mt-1.5 text-xl font-bold tabular-nums text-slate-900">
                {workspace.scanItems.filter((i) => i.status === 'dismissed').length}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Protected from double-adds</div>
            </div>
            {(() => {
              const billingSummary = getBillingUsageSummary(
                resolveWorkspaceBillingRecord(workspace),
              );
              return (
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
                  <div className="text-xs font-semibold text-slate-500">Monthly Scan Allowance</div>
                  <div className="mt-1.5 text-xl font-bold tabular-nums text-emerald-700">
                    {billingSummary.scansUsed.toLocaleString()} /{' '}
                    {(billingSummary.monthlyCap + billingSummary.bonusBalance).toLocaleString()}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {billingSummary.plan.name} plan
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-1">
                Scan &amp; Sift Outcomes
              </h3>
              <p className="text-xs text-slate-500 mb-3">
                How scanned cards were sorted into your active bins.
              </p>
            </div>

            {scanStats.total === 0 || scanStats.byStatus.every((s) => s.count === 0) ? (
              <AnalyticsEmptyCard
                icon={Camera}
                title="No scanned cards yet"
                description="Scan singles with your camera or tabletop sorter to track match accuracy and bin routing."
                actionLabel="Start Scanning"
                onAction={() => onNavigate?.('scanning')}
              />
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={scanStats.byStatus}
                      dataKey="count"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={44}
                      outerRadius={78}
                      paddingAngle={2}
                    >
                      {scanStats.byStatus.map((entry, idx) => (
                        <Cell
                          key={entry.name}
                          fill={CHART_COLORS[idx % CHART_COLORS.length]}
                          stroke="#ffffff"
                          strokeWidth={2}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      content={
                        <RichTooltip
                          currency={currency}
                          totalForPct={scanStats.total}
                          isCount
                        />
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Recent Scanning Sessions ({workspace.scanSessions.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Batches scanned by photo upload, phone camera, or tabletop card sorter.
              </p>
            </div>
            {workspace.scanSessions.length === 0 ? (
              <div className="p-5 flex-1 flex">
                <AnalyticsEmptyCard
                  icon={ScanLine}
                  title="No scanning sessions recorded"
                  description="Start a scanning session to batch-identify singles and route them into storage boxes."
                  actionLabel="Open Scanner"
                  onAction={() => onNavigate?.('scanning')}
                />
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {workspace.scanSessions.map((sess) => {
                  const sessionItemCount = workspace.scanItems.filter(
                    (i) => i.session_id === sess.id || i.batch_id === sess.id,
                  ).length;
                  const cardCount = Math.max(sess.total_scanned, sessionItemCount);
                  return (
                    <div
                      key={sess.id}
                      className="flex items-center justify-between px-5 py-3.5 text-sm"
                    >
                      <div>
                        <div className="font-semibold text-slate-900">{sess.name}</div>
                        <div className="text-xs text-slate-500">
                          {sess.mode === 'scan_and_sift' ? 'Scan & Sift Sorting' : 'Standard Scan'}
                        </div>
                      </div>
                      <div className="tabular-nums text-xs font-semibold text-slate-700 whitespace-nowrap">
                        {cardCount} {cardCount === 1 ? 'card' : 'cards'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          </div>

          {/* Top Scan Review & Failure Reasons */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Top Scan Review &amp; Failure Reasons
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Diagnoses why cards were held for review (glare, blur, finish, language, or timeouts).
              </p>
            </div>
            {scanStats.topFailureReasons.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">
                No scan review issues recorded yet — all scanned cards read cleanly.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {scanStats.topFailureReasons.map((entry) => (
                  <div
                    key={entry.reason}
                    className="flex items-center justify-between px-5 py-3 text-xs"
                  >
                    <span className="font-semibold text-slate-800">{entry.reason}</span>
                    <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 font-semibold tabular-nums text-amber-800">
                      {entry.count} {entry.count === 1 ? 'card' : 'cards'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

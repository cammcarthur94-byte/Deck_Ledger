import {getDaysInInventory} from '@/src/lib/catalog/intelligence';
import {
  convertAmount,
  DEFAULT_FX_RATES,
  getOrgCurrencyContext,
  normalizeCurrency,
  roundMoney,
} from '@/src/lib/currency';
import type {Order, OrderPlatform, TenantWorkspace} from '@/src/types/domain';

export function isSoldOrderStatus(status: Order['status']): boolean {
  return status === 'paid' || status === 'packed' || status === 'shipped';
}

export function computeOrderAccounting(order: Order, cogs: number) {
  const fx =
    typeof order.fx_rate_snapshot === 'number' && order.fx_rate_snapshot > 0
      ? order.fx_rate_snapshot
      : 1;
  const salesTax = roundMoney(Math.max(0, order.sales_tax ?? 0) * fx);
  const grossExclTax = roundMoney(order.total_amount * fx - salesTax);
  const fees = roundMoney(order.fee_amount * fx);
  const shippingCollected = roundMoney(
    Math.max(0, order.shipping_charged ?? order.shipping_collected ?? order.shipping_amount) * fx,
  );
  const shippingLabelCost = roundMoney(
    Math.max(0, order.shipping_cost ?? order.shipping_label_cost ?? 0) * fx,
  );
  const packagingCost = roundMoney(Math.max(0, order.packaging_cost ?? 0) * fx);
  const shippingAndPackaging = roundMoney(shippingLabelCost + packagingCost);
  const netProfit = roundMoney(grossExclTax - fees - shippingAndPackaging - cogs);

  return {
    fx,
    salesTax,
    grossExclTax,
    fees,
    shippingCollected,
    shippingLabelCost,
    packagingCost,
    shippingAndPackaging,
    netProfit,
  };
}

export type AnalyticsTimeframe = '7d' | '14d' | '30d' | '60d' | '90d' | 'ytd' | 'all';

export interface SalesAndProfitChannelRow {
  platformKey: OrderPlatform;
  platform: string;
  orders: number;
  cardsSold: number;
  totalSales: number;
  fees: number;
  effectiveFeePct: number | null;
  netProfit: number;
  marginPct: number | null;
  color: string;
}

export interface SalesAndProfitTimelinePoint {
  key: string;
  date: string;
  fullDate: string;
  totalSales: number;
  netProfit: number;
  fees: number;
  orders: number;
}

export interface SalesAndProfitTopCardRow {
  id: string;
  title: string;
  category: string;
  language: string;
  finish: string;
  qtySold: number;
  totalSales: number;
  netProfit: number;
}

export interface SalesByCardValueBucket {
  id: 'under_1' | '1_to_4_99' | '5_to_9_99' | '10_to_24_99' | '25_to_99_99' | '100_plus';
  label: string;
  cardsSold: number;
  totalSales: number;
  netProfit: number;
  sharePct: number;
}

export interface SalesAndProfitReport {
  totalSales: number;
  cardsSold: number;
  orderCount: number;
  aov: number | null;
  marketplaceFees: number;
  effectiveFeePct: number | null;
  shippingCollected: number;
  shippingAndPackaging: number;
  cogs: number;
  salesTaxCollected: number;
  netProfit: number;
  marginPct: number | null;
  missingCostCount: number;
  channelRows: SalesAndProfitChannelRow[];
  timeline: SalesAndProfitTimelinePoint[];
  topSellingCards: SalesAndProfitTopCardRow[];
  salesByValueBuckets: SalesByCardValueBucket[];
  granularity: 'day' | 'week';
  deltas: {
    totalSalesPct: number | null;
    cardsSoldPct: number | null;
    aovPct: number | null;
    feesPct: number | null;
    netProfitPct: number | null;
    marginPts: number | null;
  } | null;
}

export interface AnalyticsSalesSummary {
  gross: number;
  fees: number;
  shippingAndHandling: number;
  cogs: number;
  netProfit: number;
  marginPct: number;
  orderCount: number;
}

export interface AnalyticsTimelinePoint {
  key: string;
  date: string;
  fullDate: string;
  grossSales: number;
  takeHomeProfit: number;
  fees: number;
  orders: number;
}

export interface ChannelBreakdownRow {
  platformKey: OrderPlatform;
  platform: string;
  orders: number;
  revenue: number;
  fees: number;
  activeListings: number;
  activeValue: number;
  failedSyncs: number;
  color: string;
}

export interface SalesByGameRow {
  category: string;
  orders: number;
  units: number;
  totalSales: number;
  netProfit: number;
  marginPct: number | null;
}

export interface TopMoverCardRow {
  id: string;
  title: string;
  category: string;
  setLabel: string;
  units: number;
  metricAmount: number;
  secondaryLabel: string;
}

export interface StockAgeBucket {
  id: '0_30' | '31_60' | '61_90' | '90_plus';
  label: string;
  count: number;
  units: number;
  value: number;
  sharePct: number;
  colorClass: string;
  dotColor: string;
}

export interface ProfitWaterfallStep {
  id: 'gross' | 'fees' | 'shipping' | 'cogs' | 'net';
  label: string;
  amount: number;
  isDeduction: boolean;
  pctOfGross: number;
  barColor: string;
}

const CHANNEL_META: Array<{
  key: OrderPlatform;
  label: string;
  color: string;
}> = [
  {key: 'shopify', label: 'Shopify', color: '#059669'},
  {key: 'ebay', label: 'eBay', color: '#2563EB'},
  {key: 'square', label: 'Square', color: '#4F46E5'},
  {key: 'wix', label: 'Wix', color: '#D97706'},
  {key: 'manual', label: 'In-Store / Direct', color: '#64748B'},
];

export function getAnalyticsDateRange(
  timeframe: AnalyticsTimeframe,
  nowMs: number = Date.now(),
): {startMs: number; endMs: number} {
  if (timeframe === 'all') {
    return {startMs: 0, endMs: nowMs};
  }
  if (timeframe === 'ytd') {
    const nowDate = new Date(nowMs);
    const startOfYear = new Date(Date.UTC(nowDate.getUTCFullYear(), 0, 1, 0, 0, 0, 0)).getTime();
    return {startMs: startOfYear, endMs: nowMs};
  }
  const days =
    timeframe === '7d'
      ? 7
      : timeframe === '14d'
        ? 14
        : timeframe === '30d'
          ? 30
          : timeframe === '60d'
            ? 60
            : 90;
  return {startMs: nowMs - days * 86_400_000, endMs: nowMs};
}

export function getPreviousPeriodDateRange(
  timeframe: AnalyticsTimeframe,
  nowMs: number = Date.now(),
): {startMs: number; endMs: number} | null {
  if (timeframe === 'all') {
    return null;
  }
  if (timeframe === 'ytd') {
    const nowDate = new Date(nowMs);
    const prevYearStart = new Date(
      Date.UTC(nowDate.getUTCFullYear() - 1, 0, 1, 0, 0, 0, 0),
    ).getTime();
    const prevYearEnd = new Date(
      Date.UTC(
        nowDate.getUTCFullYear() - 1,
        nowDate.getUTCMonth(),
        nowDate.getUTCDate(),
        nowDate.getUTCHours(),
        nowDate.getUTCMinutes(),
        nowDate.getUTCSeconds(),
        nowDate.getUTCMilliseconds(),
      ),
    ).getTime();
    return {startMs: prevYearStart, endMs: prevYearEnd};
  }
  const {startMs, endMs} = getAnalyticsDateRange(timeframe, nowMs);
  const span = endMs - startMs;
  return {startMs: startMs - span, endMs: startMs - 1};
}

export function getAnalyticsCutoffMs(
  timeframe: AnalyticsTimeframe,
  nowMs: number = Date.now(),
): number {
  return getAnalyticsDateRange(timeframe, nowMs).startMs;
}

export function computeAnalyticsSalesSummary(
  workspace: TenantWorkspace,
  timeframe: AnalyticsTimeframe,
  nowMs: number = Date.now(),
): {
  filteredOrders: TenantWorkspace['orders'];
  summary: AnalyticsSalesSummary;
  cogsByOrderId: Map<string, number>;
} {
  const cutoffMs = getAnalyticsCutoffMs(timeframe, nowMs);
  const filteredOrders = workspace.orders.filter((o) => {
    if (!isSoldOrderStatus(o.status)) {
      return false;
    }
    if (cutoffMs === 0) {
      return true;
    }
    const ts = new Date(o.ordered_at).getTime();
    return Number.isFinite(ts) ? ts >= cutoffMs : true;
  });

  const itemMap = new Map(workspace.inventoryItems.map((i) => [i.id, i]));
  const cogsByOrderId = new Map<string, number>();
  const orderIdSet = new Set(filteredOrders.map((o) => o.id));

  let cogs = 0;
  for (const line of workspace.orderItems) {
    if (!orderIdSet.has(line.order_id)) {
      continue;
    }
    const inv = line.inventory_item_id ? itemMap.get(line.inventory_item_id) : undefined;
    const lineCogs = (inv?.cost_basis ?? 0) * line.quantity;
    cogs += lineCogs;
    cogsByOrderId.set(line.order_id, (cogsByOrderId.get(line.order_id) ?? 0) + lineCogs);
  }

  let grossAcc = 0;
  let feesAcc = 0;
  let shippingAcc = 0;
  let netAcc = 0;
  for (const ord of filteredOrders) {
    const orderCogs = cogsByOrderId.get(ord.id) ?? 0;
    const acct = computeOrderAccounting(ord, orderCogs);
    grossAcc += acct.grossExclTax;
    feesAcc += acct.fees;
    shippingAcc += acct.shippingAndPackaging;
    netAcc += acct.netProfit;
  }

  const gross = roundMoney(grossAcc);
  const fees = roundMoney(feesAcc);
  const shippingAndHandling = roundMoney(shippingAcc);
  const roundedCogs = roundMoney(cogs);
  const netProfit = roundMoney(netAcc);
  const marginPct = gross > 0 ? Math.round((netProfit / gross) * 100) : 0;

  return {
    filteredOrders,
    summary: {
      gross,
      fees,
      shippingAndHandling,
      cogs: roundedCogs,
      netProfit,
      marginPct,
      orderCount: filteredOrders.length,
    },
    cogsByOrderId,
  };
}

export function buildEmptyTimelineBuckets(
  timeframe: AnalyticsTimeframe,
  granularity: 'day' | 'week',
  nowMs: number = Date.now(),
): Map<string, SalesAndProfitTimelinePoint> {
  const buckets = new Map<string, SalesAndProfitTimelinePoint>();
  if (timeframe === 'all') {
    return buckets;
  }
  const {startMs, endMs} = getAnalyticsDateRange(timeframe, nowMs);
  if (granularity === 'day') {
    const days =
      timeframe === '7d' ? 7 : timeframe === '14d' ? 14 : 30;
    for (let i = days - 1; i >= 0; i -= 1) {
      const dt = new Date(endMs - i * 86_400_000);
      const key = dt.toISOString().slice(0, 10);
      const label = dt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      const fullDate = dt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      });
      buckets.set(key, {
        key,
        date: label,
        fullDate,
        totalSales: 0,
        netProfit: 0,
        fees: 0,
        orders: 0,
      });
    }
    return buckets;
  }

  // Weekly buckets from startMs to endMs
  const startDt = new Date(startMs);
  const startDay = startDt.getUTCDay();
  const diffToMon = (startDay + 6) % 7;
  let cursorMs = Date.UTC(
    startDt.getUTCFullYear(),
    startDt.getUTCMonth(),
    startDt.getUTCDate() - diffToMon,
  );
  while (cursorMs <= endMs) {
    const dt = new Date(cursorMs);
    const key = dt.toISOString().slice(0, 10);
    const label = dt.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    buckets.set(key, {
      key,
      date: `Wk ${label}`,
      fullDate: `Week of ${label}`,
      totalSales: 0,
      netProfit: 0,
      fees: 0,
      orders: 0,
    });
    cursorMs += 7 * 86_400_000;
  }
  return buckets;
}

export function computeAnalyticsTimeline(
  filteredOrders: TenantWorkspace['orders'],
  cogsByOrderId: Map<string, number>,
  timeframe: AnalyticsTimeframe = '30d',
  nowMs: number = Date.now(),
): AnalyticsTimelinePoint[] {
  const granularity: 'day' | 'week' =
    timeframe === '7d' || timeframe === '14d' || timeframe === '30d' ? 'day' : 'week';
  const preBuckets = buildEmptyTimelineBuckets(timeframe, granularity, nowMs);
  const byDay = new Map<string, AnalyticsTimelinePoint>();
  for (const [k, b] of preBuckets.entries()) {
    byDay.set(k, {
      key: b.key,
      date: b.date,
      fullDate: b.fullDate,
      grossSales: 0,
      takeHomeProfit: 0,
      fees: 0,
      orders: 0,
    });
  }

  const sorted = [...filteredOrders].sort(
    (a, b) => new Date(a.ordered_at).getTime() - new Date(b.ordered_at).getTime(),
  );

  for (const ord of sorted) {
    const dt = new Date(ord.ordered_at);
    const valid = Number.isFinite(dt.getTime());
    let key = valid ? ord.ordered_at.slice(0, 10) : ord.ordered_at;
    let dateLabel = valid
      ? dt.toLocaleDateString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'})
      : ord.ordered_at.slice(5, 10);
    let fullDate = valid
      ? dt.toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'})
      : key;

    if (granularity === 'week' && valid) {
      const day = dt.getUTCDay();
      const diffToMonday = (day + 6) % 7;
      const weekStart = new Date(
        Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() - diffToMonday),
      );
      key = weekStart.toISOString().slice(0, 10);
      const label = weekStart.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      dateLabel = `Wk ${label}`;
      fullDate = `Week of ${label}`;
    }

    const orderCogs = cogsByOrderId.get(ord.id) ?? 0;
    const acct = computeOrderAccounting(ord, orderCogs);

    const cur = byDay.get(key) ?? {
      key,
      date: dateLabel,
      fullDate,
      grossSales: 0,
      takeHomeProfit: 0,
      fees: 0,
      orders: 0,
    };
    cur.grossSales = roundMoney(cur.grossSales + acct.grossExclTax);
    cur.takeHomeProfit = roundMoney(cur.takeHomeProfit + acct.netProfit);
    cur.fees = roundMoney(cur.fees + acct.fees);
    cur.orders += 1;
    byDay.set(key, cur);
  }

  return Array.from(byDay.values());
}

export function computeChannelBreakdown(
  workspace: TenantWorkspace,
  filteredOrders: TenantWorkspace['orders'],
): ChannelBreakdownRow[] {
  const currencyCtx = getOrgCurrencyContext(workspace.organization);
  return CHANNEL_META.map(({key, label, color}) => {
    const channelOrders = filteredOrders.filter((o) => o.platform === key);
    const channelListings =
      key === 'manual'
        ? []
        : workspace.marketplaceListings.filter(
            (l) => l.platform === key && l.status === 'active',
          );
    const revenue = roundMoney(
      channelOrders.reduce(
        (s, o) =>
          s + o.total_amount * (o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1),
        0,
      ),
    );
    const fees = roundMoney(
      channelOrders.reduce(
        (s, o) =>
          s + o.fee_amount * (o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1),
        0,
      ),
    );
    const activeValue = roundMoney(
      channelListings.reduce((s, l) => {
        const listingCurrency = normalizeCurrency(l.currency, currencyCtx.baseCurrency);
        const unitPrice =
          listingCurrency !== currencyCtx.baseCurrency
            ? (convertAmount(
                l.listed_price,
                listingCurrency,
                currencyCtx.baseCurrency,
                currencyCtx.fxRates ?? DEFAULT_FX_RATES,
              ) ?? l.listed_price)
            : l.listed_price;
        return s + unitPrice * l.listed_quantity;
      }, 0),
    );
    const failedSyncs =
      key === 'manual'
        ? 0
        : workspace.syncQueue.filter(
            (q) => q.platform === key && q.status === 'dead_letter',
          ).length;

    return {
      platformKey: key,
      platform: label,
      orders: channelOrders.length,
      revenue,
      fees,
      activeListings: channelListings.length,
      activeValue,
      failedSyncs,
      color,
    };
  });
}

export function computeTopMovers(
  workspace: TenantWorkspace,
  filteredOrders: TenantWorkspace['orders'],
): {
  mode: 'sold_profit' | 'stock_value';
  rows: TopMoverCardRow[];
} {
  const itemMap = new Map(workspace.inventoryItems.map((i) => [i.id, i]));
  const orderIdSet = new Set(filteredOrders.map((o) => o.id));
  const orderFxById = new Map<string, number>();
  for (const o of filteredOrders) {
    orderFxById.set(
      o.id,
      o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1,
    );
  }
  const soldLines = workspace.orderItems.filter((line) => orderIdSet.has(line.order_id));

  if (soldLines.length > 0) {
    const byCard = new Map<string, TopMoverCardRow>();
    for (const line of soldLines) {
      const inv = line.inventory_item_id ? itemMap.get(line.inventory_item_id) : undefined;
      const unitCost = inv?.cost_basis ?? 0;
      const fx = orderFxById.get(line.order_id) ?? 1;
      const lineProfit = roundMoney((line.unit_price * fx - unitCost) * line.quantity);
      const mapKey = inv?.id ?? line.sku ?? line.title;
      const existing = byCard.get(mapKey) ?? {
        id: mapKey,
        title: line.title,
        category: inv?.category ?? 'Trading Cards',
        setLabel: inv ? `${inv.set_name} #${inv.card_number}` : line.sku,
        units: 0,
        metricAmount: 0,
        secondaryLabel: 'est. profit',
      };
      existing.units += line.quantity;
      existing.metricAmount = roundMoney(existing.metricAmount + lineProfit);
      byCard.set(mapKey, existing);
    }

    return {
      mode: 'sold_profit',
      rows: Array.from(byCard.values())
        .sort((a, b) => b.metricAmount - a.metricAmount)
        .slice(0, 5),
    };
  }

  const inStockRows = workspace.inventoryItems
    .filter((i) => i.status !== 'archived' && i.status !== 'sold_out' && i.quantity > 0)
    .map((item) => ({
      id: item.id,
      title: item.title,
      category: item.category,
      setLabel: `${item.set_name} #${item.card_number}`,
      units: item.quantity,
      metricAmount: roundMoney(item.quantity * item.list_price),
      secondaryLabel: 'stock value',
    }))
    .sort((a, b) => b.metricAmount - a.metricAmount)
    .slice(0, 5);

  return {
    mode: 'stock_value',
    rows: inStockRows,
  };
}

export function computeSalesByGame(
  workspace: TenantWorkspace,
  filteredOrders: TenantWorkspace['orders'],
): SalesByGameRow[] {
  const itemMap = new Map(workspace.inventoryItems.map((i) => [i.id, i]));
  const soldOrders = filteredOrders.filter((o) => isSoldOrderStatus(o.status));
  const soldOrderIds = new Set(soldOrders.map((o) => o.id));
  const linesByOrderId = new Map<string, TenantWorkspace['orderItems']>();

  for (const line of workspace.orderItems) {
    if (!soldOrderIds.has(line.order_id)) continue;
    const list = linesByOrderId.get(line.order_id) ?? [];
    list.push(line);
    linesByOrderId.set(line.order_id, list);
  }

  const byGame = new Map<
    string,
    {
      orderIds: Set<string>;
      units: number;
      totalSales: number;
      netProfit: number;
    }
  >();

  for (const order of soldOrders) {
    const fx = order.fx_rate_snapshot && order.fx_rate_snapshot > 0 ? order.fx_rate_snapshot : 1;
    const lines = linesByOrderId.get(order.id) ?? [];
    if (lines.length === 0) continue;

    const lineSubtotals = lines.map((l) => l.unit_price * l.quantity * fx);
    const totalLineRevenue = lineSubtotals.reduce((s, v) => s + v, 0);
    const orderCogs = lines.reduce((s, l) => {
      const inv = l.inventory_item_id ? itemMap.get(l.inventory_item_id) : undefined;
      return s + (inv?.cost_basis ?? 0) * l.quantity;
    }, 0);
    const acct = computeOrderAccounting(order, orderCogs);

    lines.forEach((line, idx) => {
      const inv = line.inventory_item_id ? itemMap.get(line.inventory_item_id) : undefined;
      const category = inv?.category ?? 'Trading Cards';
      const lineSales = lineSubtotals[idx];
      const share = totalLineRevenue > 0 ? lineSales / totalLineRevenue : 1 / lines.length;
      const lineCogs = (inv?.cost_basis ?? 0) * line.quantity;
      const allocatedFees = acct.fees * share;
      const allocatedShipping = acct.shippingAndPackaging * share;
      const lineProfit = lineSales - lineCogs - allocatedFees - allocatedShipping;

      const cur = byGame.get(category) ?? {
        orderIds: new Set<string>(),
        units: 0,
        totalSales: 0,
        netProfit: 0,
      };
      cur.orderIds.add(order.id);
      cur.units += line.quantity;
      cur.totalSales = roundMoney(cur.totalSales + lineSales);
      cur.netProfit = roundMoney(cur.netProfit + lineProfit);
      byGame.set(category, cur);
    });
  }

  return Array.from(byGame.entries())
    .map(([category, stats]) => ({
      category,
      orders: stats.orderIds.size,
      units: stats.units,
      totalSales: stats.totalSales,
      netProfit: stats.netProfit,
      marginPct:
        stats.totalSales > 0 ? Math.round((stats.netProfit / stats.totalSales) * 1000) / 10 : null,
    }))
    .sort((a, b) => b.totalSales - a.totalSales);
}

export function computeStockAgeBreakdown(
  workspace: TenantWorkspace,
  nowMs: number = Date.now(),
): {
  totalUnits: number;
  totalValue: number;
  buckets: StockAgeBucket[];
} {
  const buckets: StockAgeBucket[] = [
    {
      id: '0_30',
      label: '0–30 days',
      count: 0,
      units: 0,
      value: 0,
      sharePct: 0,
      colorClass: 'bg-emerald-500',
      dotColor: '#10B981',
    },
    {
      id: '31_60',
      label: '31–60 days',
      count: 0,
      units: 0,
      value: 0,
      sharePct: 0,
      colorClass: 'bg-blue-500',
      dotColor: '#3B82F6',
    },
    {
      id: '61_90',
      label: '61–90 days',
      count: 0,
      units: 0,
      value: 0,
      sharePct: 0,
      colorClass: 'bg-amber-500',
      dotColor: '#F59E0B',
    },
    {
      id: '90_plus',
      label: '90+ days',
      count: 0,
      units: 0,
      value: 0,
      sharePct: 0,
      colorClass: 'bg-red-500',
      dotColor: '#EF4444',
    },
  ];

  const activeItems = workspace.inventoryItems.filter(
    (item) => item.status !== 'archived' && item.status !== 'sold_out' && item.quantity > 0,
  );

  let totalUnits = 0;
  let totalValue = 0;

  for (const item of activeItems) {
    const days = getDaysInInventory(item, nowMs);
    const idx = days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3;
    const itemVal = roundMoney(item.quantity * item.list_price);
    buckets[idx].count += 1;
    buckets[idx].units += item.quantity;
    buckets[idx].value = roundMoney(buckets[idx].value + itemVal);
    totalUnits += item.quantity;
    totalValue = roundMoney(totalValue + itemVal);
  }

  for (const bucket of buckets) {
    bucket.sharePct = totalUnits > 0 ? Math.round((bucket.units / totalUnits) * 100) : 0;
  }

  return {totalUnits, totalValue, buckets};
}

export function computeProfitWaterfall(summary: AnalyticsSalesSummary): ProfitWaterfallStep[] {
  const gross = Math.max(0, summary.gross);
  const pct = (val: number) => (gross > 0 ? Math.round((Math.abs(val) / gross) * 100) : 0);

  return [
    {
      id: 'gross',
      label: 'Gross Sales',
      amount: summary.gross,
      isDeduction: false,
      pctOfGross: gross > 0 ? 100 : 0,
      barColor: 'bg-slate-800',
    },
    {
      id: 'fees',
      label: 'Marketplace Fees',
      amount: summary.fees,
      isDeduction: true,
      pctOfGross: pct(summary.fees),
      barColor: 'bg-amber-500',
    },
    {
      id: 'shipping',
      label: 'Packaging & Shipping',
      amount: summary.shippingAndHandling,
      isDeduction: true,
      pctOfGross: pct(summary.shippingAndHandling),
      barColor: 'bg-blue-500',
    },
    {
      id: 'cogs',
      label: 'Card Cost',
      amount: summary.cogs,
      isDeduction: true,
      pctOfGross: pct(summary.cogs),
      barColor: 'bg-slate-400',
    },
    {
      id: 'net',
      label: 'Take-Home Profit',
      amount: summary.netProfit,
      isDeduction: false,
      pctOfGross: gross > 0 ? Math.max(0, Math.round((summary.netProfit / gross) * 100)) : 0,
      barColor: summary.netProfit >= 0 ? 'bg-emerald-600' : 'bg-red-500',
    },
  ];
}

function computePeriodTotals(params: {
  workspace: TenantWorkspace;
  startMs: number;
  endMs: number;
  channelFilter: 'all' | OrderPlatform;
}) {
  const {workspace, startMs, endMs, channelFilter} = params;
  const orders = workspace.orders.filter((o) => {
    if (!isSoldOrderStatus(o.status)) {
      return false;
    }
    if (channelFilter !== 'all' && o.platform !== channelFilter) {
      return false;
    }
    const ts = new Date(o.ordered_at).getTime();
    if (!Number.isFinite(ts)) {
      return startMs === 0;
    }
    return ts >= startMs && ts <= endMs;
  });

  const orderIdSet = new Set(orders.map((o) => o.id));
  const itemMap = new Map(workspace.inventoryItems.map((i) => [i.id, i]));
  const cogsByOrderId = new Map<string, number>();
  const cardsByOrderId = new Map<string, number>();
  let cardsSold = 0;
  let missingCostCount = 0;

  for (const line of workspace.orderItems) {
    if (!orderIdSet.has(line.order_id)) {
      continue;
    }
    const inv = line.inventory_item_id ? itemMap.get(line.inventory_item_id) : undefined;
    const unitCost = inv?.cost_basis ?? 0;
    if (unitCost <= 0) {
      missingCostCount += line.quantity;
    }
    const lineCogs = unitCost * line.quantity;
    cardsSold += line.quantity;
    cogsByOrderId.set(line.order_id, (cogsByOrderId.get(line.order_id) ?? 0) + lineCogs);
    cardsByOrderId.set(line.order_id, (cardsByOrderId.get(line.order_id) ?? 0) + line.quantity);
  }

  let totalSales = 0;
  let marketplaceFees = 0;
  let shippingCollected = 0;
  let shippingAndPackaging = 0;
  let salesTaxCollected = 0;
  let cogs = 0;
  let netProfit = 0;

  for (const ord of orders) {
    const orderCogs = cogsByOrderId.get(ord.id) ?? 0;
    const acct = computeOrderAccounting(ord, orderCogs);
    totalSales += acct.grossExclTax;
    marketplaceFees += acct.fees;
    shippingCollected += acct.shippingCollected;
    shippingAndPackaging += acct.shippingAndPackaging;
    salesTaxCollected += acct.salesTax;
    cogs += orderCogs;
    netProfit += acct.netProfit;
  }

  totalSales = roundMoney(totalSales);
  marketplaceFees = roundMoney(marketplaceFees);
  shippingCollected = roundMoney(shippingCollected);
  shippingAndPackaging = roundMoney(shippingAndPackaging);
  salesTaxCollected = roundMoney(salesTaxCollected);
  cogs = roundMoney(cogs);
  netProfit = roundMoney(netProfit);

  const orderCount = orders.length;
  const aov = orderCount > 0 ? roundMoney(totalSales / orderCount) : null;
  const effectiveFeePct =
    totalSales > 0 ? Math.round((marketplaceFees / totalSales) * 1000) / 10 : null;
  const marginPct =
    totalSales > 0 ? Math.round((netProfit / totalSales) * 1000) / 10 : null;

  return {
    orders,
    cogsByOrderId,
    cardsByOrderId,
    totalSales,
    cardsSold,
    orderCount,
    aov,
    marketplaceFees,
    effectiveFeePct,
    shippingCollected,
    shippingAndPackaging,
    cogs,
    salesTaxCollected,
    netProfit,
    marginPct,
    missingCostCount,
  };
}

function pctDelta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) {
    return null;
  }
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

export function computeSalesAndProfitReport(params: {
  workspace: TenantWorkspace;
  timeframe: AnalyticsTimeframe;
  channelFilter?: 'all' | OrderPlatform;
  includePreviousPeriod?: boolean;
  nowMs?: number;
}): SalesAndProfitReport {
  const nowMs = params.nowMs ?? Date.now();
  const channelFilter = params.channelFilter ?? 'all';
  const {startMs, endMs} = getAnalyticsDateRange(params.timeframe, nowMs);

  const cur = computePeriodTotals({
    workspace: params.workspace,
    startMs,
    endMs,
    channelFilter,
  });

  const granularity: 'day' | 'week' =
    params.timeframe === '7d' || params.timeframe === '14d' || params.timeframe === '30d'
      ? 'day'
      : 'week';

  const byBucket = buildEmptyTimelineBuckets(params.timeframe, granularity, nowMs);
  const sortedOrders = [...cur.orders].sort(
    (a, b) => new Date(a.ordered_at).getTime() - new Date(b.ordered_at).getTime(),
  );

  for (const ord of sortedOrders) {
    const dt = new Date(ord.ordered_at);
    const valid = Number.isFinite(dt.getTime());
    let key = valid ? ord.ordered_at.slice(0, 10) : ord.ordered_at;
    let dateLabel = valid
      ? dt.toLocaleDateString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'})
      : ord.ordered_at.slice(5, 10);
    let fullDate = valid
      ? dt.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        })
      : key;

    if (granularity === 'week' && valid) {
      const day = dt.getUTCDay();
      const diffToMonday = (day + 6) % 7;
      const weekStart = new Date(
        Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() - diffToMonday),
      );
      key = weekStart.toISOString().slice(0, 10);
      const label = weekStart.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      dateLabel = `Wk ${label}`;
      fullDate = `Week of ${label}`;
    }

    const orderCogs = cur.cogsByOrderId.get(ord.id) ?? 0;
    const acct = computeOrderAccounting(ord, orderCogs);
    const point = byBucket.get(key) ?? {
      key,
      date: dateLabel,
      fullDate,
      totalSales: 0,
      netProfit: 0,
      fees: 0,
      orders: 0,
    };
    point.totalSales = roundMoney(point.totalSales + acct.grossExclTax);
    point.netProfit = roundMoney(point.netProfit + acct.netProfit);
    point.fees = roundMoney(point.fees + acct.fees);
    point.orders += 1;
    byBucket.set(key, point);
  }

  const channelRows: SalesAndProfitChannelRow[] = CHANNEL_META.map(({key, label, color}) => {
    const chOrders = cur.orders.filter((o) => o.platform === key);
    let chSales = 0;
    let chFees = 0;
    let chNet = 0;
    let chCards = 0;
    for (const ord of chOrders) {
      const orderCogs = cur.cogsByOrderId.get(ord.id) ?? 0;
      const acct = computeOrderAccounting(ord, orderCogs);
      chSales += acct.grossExclTax;
      chFees += acct.fees;
      chNet += acct.netProfit;
      chCards += cur.cardsByOrderId.get(ord.id) ?? 0;
    }
    chSales = roundMoney(chSales);
    chFees = roundMoney(chFees);
    chNet = roundMoney(chNet);
    return {
      platformKey: key,
      platform: label,
      orders: chOrders.length,
      cardsSold: chCards,
      totalSales: chSales,
      fees: chFees,
      effectiveFeePct: chSales > 0 ? Math.round((chFees / chSales) * 1000) / 10 : null,
      netProfit: chNet,
      marginPct: chSales > 0 ? Math.round((chNet / chSales) * 1000) / 10 : null,
      color,
    };
  });

  let deltas: SalesAndProfitReport['deltas'] = null;
  if (params.includePreviousPeriod) {
    const prevRange = getPreviousPeriodDateRange(params.timeframe, nowMs);
    if (prevRange) {
      const prev = computePeriodTotals({
        workspace: params.workspace,
        startMs: prevRange.startMs,
        endMs: prevRange.endMs,
        channelFilter,
      });
      deltas = {
        totalSalesPct: pctDelta(cur.totalSales, prev.totalSales),
        cardsSoldPct: pctDelta(cur.cardsSold, prev.cardsSold),
        aovPct: pctDelta(cur.aov, prev.aov),
        feesPct: pctDelta(cur.marketplaceFees, prev.marketplaceFees),
        netProfitPct: pctDelta(cur.netProfit, prev.netProfit),
        marginPts:
          cur.marginPct !== null && prev.marginPct !== null
            ? Math.round((cur.marginPct - prev.marginPct) * 10) / 10
            : null,
      };
    }
  }

  const itemMap = new Map(params.workspace.inventoryItems.map((i) => [i.id, i]));
  const orderMap = new Map(cur.orders.map((o) => [o.id, o]));
  const cardAgg = new Map<string, SalesAndProfitTopCardRow>();
  const valueBucketList: SalesByCardValueBucket[] = [
    {id: 'under_1', label: 'Under $1.00', cardsSold: 0, totalSales: 0, netProfit: 0, sharePct: 0},
    {id: '1_to_4_99', label: '$1.00 – $4.99', cardsSold: 0, totalSales: 0, netProfit: 0, sharePct: 0},
    {id: '5_to_9_99', label: '$5.00 – $9.99', cardsSold: 0, totalSales: 0, netProfit: 0, sharePct: 0},
    {id: '10_to_24_99', label: '$10.00 – $24.99', cardsSold: 0, totalSales: 0, netProfit: 0, sharePct: 0},
    {id: '25_to_99_99', label: '$25.00 – $99.99', cardsSold: 0, totalSales: 0, netProfit: 0, sharePct: 0},
    {id: '100_plus', label: '$100.00+', cardsSold: 0, totalSales: 0, netProfit: 0, sharePct: 0},
  ];
  const getValueBucketIdx = (unitPrice: number): number => {
    if (unitPrice < 1) return 0;
    if (unitPrice < 5) return 1;
    if (unitPrice < 10) return 2;
    if (unitPrice < 25) return 3;
    if (unitPrice < 100) return 4;
    return 5;
  };

  for (const line of params.workspace.orderItems) {
    const ord = orderMap.get(line.order_id);
    if (!ord) {
      continue;
    }
    const inv = line.inventory_item_id ? itemMap.get(line.inventory_item_id) : undefined;
    const key = inv?.id ?? line.sku ?? line.title;
    const fx =
      typeof ord.fx_rate_snapshot === 'number' && ord.fx_rate_snapshot > 0
        ? ord.fx_rate_snapshot
        : 1;
    const unitConverted = line.unit_price * fx;
    const lineRevenue = roundMoney(unitConverted * line.quantity);
    const lineCost = roundMoney((inv?.cost_basis ?? 0) * line.quantity);
    const orderTotal = Math.max(0.01, ord.total_amount * fx);
    const allocatedFees = roundMoney((ord.fee_amount * fx) * (lineRevenue / orderTotal));
    const lineProfit = roundMoney(lineRevenue - lineCost - allocatedFees);

    const bucket = valueBucketList[getValueBucketIdx(unitConverted)];
    bucket.cardsSold += line.quantity;
    bucket.totalSales = roundMoney(bucket.totalSales + lineRevenue);
    bucket.netProfit = roundMoney(bucket.netProfit + lineProfit);

    const existing = cardAgg.get(key) ?? {
      id: key,
      title: inv?.title ?? line.title,
      category: inv?.category ?? 'Card',
      language: inv?.language ?? 'EN',
      finish: inv?.finish ?? 'normal',
      qtySold: 0,
      totalSales: 0,
      netProfit: 0,
    };
    existing.qtySold += line.quantity;
    existing.totalSales = roundMoney(existing.totalSales + lineRevenue);
    existing.netProfit = roundMoney(existing.netProfit + lineProfit);
    cardAgg.set(key, existing);
  }
  const bucketSalesTotal = valueBucketList.reduce((s, b) => s + b.totalSales, 0);
  for (const b of valueBucketList) {
    b.sharePct = bucketSalesTotal > 0 ? Math.round((b.totalSales / bucketSalesTotal) * 100) : 0;
  }
  const topSellingCards = Array.from(cardAgg.values())
    .sort((a, b) => b.netProfit - a.netProfit)
    .slice(0, 5);

  return {
    totalSales: cur.totalSales,
    cardsSold: cur.cardsSold,
    orderCount: cur.orderCount,
    aov: cur.aov,
    marketplaceFees: cur.marketplaceFees,
    effectiveFeePct: cur.effectiveFeePct,
    shippingCollected: cur.shippingCollected,
    shippingAndPackaging: cur.shippingAndPackaging,
    cogs: cur.cogs,
    salesTaxCollected: cur.salesTaxCollected,
    netProfit: cur.netProfit,
    marginPct: cur.marginPct,
    missingCostCount: cur.missingCostCount,
    channelRows,
    timeline: Array.from(byBucket.values()),
    topSellingCards,
    salesByValueBuckets: valueBucketList,
    granularity,
    deltas,
  };
}

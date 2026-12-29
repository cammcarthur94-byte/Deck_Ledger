import {getBillingUsageSummary} from '@/src/lib/billing/plans';
import {FEATURES} from '@/src/config/features';
import {
  DEFAULT_AGING_DAYS_THRESHOLD,
  DEFAULT_PRICE_VARIANCE_THRESHOLD,
  findAgingDeadStock,
  scanCatalogPriceOutliers,
} from '@/src/lib/catalog/intelligence';
import {roundMoney} from '@/src/lib/currency';
import {findUnpricedItems} from '@/src/lib/inventory/cleanup';
import type {NavigationPresetFilter} from '@/src/components/views/AnalyticsView';
import type {NavViewId, PlanTier, TenantWorkspace} from '@/src/types/domain';

export type DashboardTimeframe = '7d' | '30d' | '90d';
export type DashboardTrendMetric = 'revenue' | 'net_profit' | 'cards_added';
export type DashboardStockMode = 'value' | 'units';

export interface ChecklistStep {
  id: 'connect_marketplace' | 'confirm_storage' | 'scan_first_five' | 'review_price_rules';
  title: string;
  description: string;
  targetView: NavViewId;
  actionLabel: string;
  autoCompleted: boolean;
  completed: boolean;
  progressText?: string;
}

export interface DashboardKpiSummary {
  totalRetailValue: number;
  totalCostBasis: number;
  estimatedMarginPct: number | null;
  retailTrend30dPct: number | null;
  retailAdded30dValue: number;
  totalCardEntries: number;
  totalCopiesInStock: number;
  openOrdersCount: number;
  openOrdersValue: number;
  totalOrdersCount: number;
  activeListingsCount: number;
  listedCopiesCount: number;
  connectedChannelsCount: number;
  listedStockPct: number;
  alertsTotal: number;
  needsReviewCount: number;
  missingPriceCount: number;
  aging90dCount: number;
  pendingProposalsCount: number;
  failedSyncCount: number;
  priceOutlierCount: number;
  otherAlertsCount: number;
}

export interface TrendPoint {
  key: string;
  label: string;
  fullDate: string;
  revenue: number;
  net_profit: number;
  cards_added: number;
}

export interface GameSnapshotSlice {
  category: string;
  shortName: string;
  value: number;
  units: number;
  valuePct: number;
  unitsPct: number;
  color: string;
}

export interface PipelineStage {
  id: 'scanned' | 'needs_review' | 'in_storage' | 'listed' | 'sold';
  label: string;
  count: number;
  unitLabel: string;
  targetView: NavViewId;
  preset?: NavigationPresetFilter;
}

export interface ActionQueueItem {
  id: string;
  severity: 'critical' | 'warning' | 'info' | 'action';
  categoryLabel: string;
  title: string;
  detail: string;
  ctaLabel: string;
  targetView: NavViewId;
  preset?: NavigationPresetFilter;
}

export interface MonthlyScanAllowance {
  planTier: PlanTier;
  planLabel: string;
  used: number;
  limit: number;
  remaining: number;
  percent: number;
  status: 'healthy' | 'warning' | 'critical';
}

const PLAN_MONTHLY_SCAN_LIMITS: Record<PlanTier, {limit: number; label: string}> = {
  starter: {limit: 3000, label: 'Starter'},
  pro: {limit: 8000, label: 'Pro'},
  business: {limit: 20000, label: 'Store'},
  scale: {limit: 50000, label: 'Scale'},
};

const GAME_CHART_COLORS = [
  '#059669', // emerald-600
  '#2563EB', // blue-600
  '#4F46E5', // indigo-600
  '#D97706', // amber-600
  '#0D9488', // teal-600
  '#64748B', // slate-500
];

const SHORT_GAME_LABELS: Record<string, string> = {
  'Magic: The Gathering': 'MTG',
  'Pokémon TCG': 'Pokémon',
  'Disney Lorcana': 'Lorcana',
  'Dragon Ball Super': 'Dragon Ball',
  'Star Wars: Unlimited': 'Star Wars',
  'Flesh and Blood': 'Flesh & Blood',
  'Sports Cards': 'Sports',
};

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortDay(date: Date): string {
  return date.toLocaleDateString('en-US', {month: 'short', day: 'numeric'});
}

export function computeDashboardKpis(
  workspace: TenantWorkspace,
  nowMs: number = Date.now(),
): DashboardKpiSummary {
  const activeStockItems = workspace.inventoryItems.filter(
    (item) => item.status !== 'archived' && item.status !== 'sold_out' && item.quantity > 0,
  );

  const totalRetailValue = roundMoney(
    workspace.inventoryItems.reduce((sum, item) => sum + item.quantity * item.list_price, 0),
  );
  const totalCostBasis = roundMoney(
    workspace.inventoryItems.reduce((sum, item) => sum + item.quantity * item.cost_basis, 0),
  );
  const estimatedMarginPct =
    totalRetailValue > 0 && totalCostBasis > 0
      ? Math.round(((totalRetailValue - totalCostBasis) / totalRetailValue) * 100)
      : null;

  // 30-day retail value growth trend (only shown when prior baseline and recent additions both exist)
  const thirtyDaysAgoMs = nowMs - 30 * 86_400_000;
  let priorValue = 0;
  let recentAddedValue = 0;
  for (const item of workspace.inventoryItems) {
    const itemVal = item.quantity * item.list_price;
    if (itemVal <= 0) {
      continue;
    }
    const createdMs = new Date(item.created_at).getTime();
    if (Number.isFinite(createdMs) && createdMs < thirtyDaysAgoMs) {
      priorValue += itemVal;
    } else {
      recentAddedValue += itemVal;
    }
  }
  const retailTrend30dPct =
    priorValue > 0 && recentAddedValue > 0
      ? Math.round((recentAddedValue / priorValue) * 100)
      : null;

  const totalCardEntries = workspace.inventoryItems.length;
  const totalCopiesInStock = workspace.inventoryItems.reduce((sum, item) => sum + item.quantity, 0);

  const openOrders = workspace.orders.filter(
    (o) => o.status === 'pending' || o.status === 'paid',
  );
  const openOrdersValue = roundMoney(
    openOrders.reduce((sum, o) => sum + o.total_amount, 0),
  );

  const activeListings = workspace.marketplaceListings.filter((l) => l.status === 'active');
  const connectedChannelsCount = workspace.marketplaceConnections.filter(
    (c) => c.status === 'connected',
  ).length;

  const listedItemIds = new Set(activeListings.map((l) => l.inventory_item_id));
  const listedCopiesCount = activeStockItems.reduce(
    (sum, item) =>
      sum + (listedItemIds.has(item.id) || item.status === 'listed' ? item.quantity : 0),
    0,
  );
  const activeStockCopies = activeStockItems.reduce((sum, item) => sum + item.quantity, 0);
  const listedStockPct =
    activeStockCopies > 0
      ? Math.min(100, Math.round((listedCopiesCount / activeStockCopies) * 100))
      : 0;

  const needsReviewCount = workspace.scanItems.filter((i) => i.status === 'manual_review').length;
  const missingPriceCount = findUnpricedItems(workspace.inventoryItems).length;
  const aging90dCount = findAgingDeadStock(
    workspace.inventoryItems,
    DEFAULT_AGING_DAYS_THRESHOLD,
  ).length;
  const pendingProposalsCount = workspace.repricingProposals.filter(
    (p) => p.status === 'pending',
  ).length;
  const failedSyncCount = workspace.syncQueue.filter((q) => q.status === 'dead_letter').length;
  const priceOutlierCount = Object.keys(
    scanCatalogPriceOutliers(workspace.inventoryItems, DEFAULT_PRICE_VARIANCE_THRESHOLD),
  ).length;

  const alertsTotal =
    needsReviewCount +
    missingPriceCount +
    aging90dCount +
    pendingProposalsCount +
    failedSyncCount +
    priceOutlierCount;

  return {
    totalRetailValue,
    totalCostBasis,
    estimatedMarginPct,
    retailTrend30dPct,
    retailAdded30dValue: roundMoney(recentAddedValue),
    totalCardEntries,
    totalCopiesInStock,
    openOrdersCount: openOrders.length,
    openOrdersValue,
    totalOrdersCount: workspace.orders.length,
    activeListingsCount: activeListings.length,
    listedCopiesCount,
    connectedChannelsCount,
    listedStockPct,
    alertsTotal,
    needsReviewCount,
    missingPriceCount,
    aging90dCount,
    pendingProposalsCount,
    failedSyncCount,
    priceOutlierCount,
    otherAlertsCount: pendingProposalsCount + failedSyncCount + priceOutlierCount,
  };
}

export function computeGettingStartedSteps(
  workspace: TenantWorkspace,
  manualChecks: Partial<Record<ChecklistStep['id'], boolean>> = {},
): ChecklistStep[] {
  const hasConnectedStore = workspace.marketplaceConnections.some(
    (c) => c.status === 'connected',
  );
  const hasConfirmedStorage =
    workspace.storageLocations.length > 1 ||
    workspace.storageLocations.some(
      (loc) => loc.last_sequence_num > 0 || loc.updated_at !== loc.created_at,
    );

  const sessionScansTotal = workspace.scanSessions.reduce(
    (sum, s) => sum + Math.max(0, s.total_scanned),
    0,
  );
  const scannedCardsProgress = Math.max(
    workspace.scanItems.length,
    sessionScansTotal,
    workspace.inventoryItems.length,
  );
  const hasFiveScanned = scannedCardsProgress >= 5;
  const hasPriceRules = workspace.repricingRules.length > 0;

  return [
    {
      id: 'connect_marketplace',
      title: 'Connect a marketplace',
      description: 'Link eBay, Shopify, Square, or Wix to publish singles and sync orders.',
      targetView: 'marketplaces',
      actionLabel: 'Connect Store',
      autoCompleted: hasConnectedStore,
      completed: hasConnectedStore || Boolean(manualChecks.connect_marketplace),
    },
    {
      id: 'confirm_storage',
      title: 'Confirm your storage boxes',
      description: 'Review slot labels and box limits so every scanned card gets a home.',
      targetView: 'locations',
      actionLabel: 'Review Boxes',
      autoCompleted: hasConfirmedStorage,
      completed: hasConfirmedStorage || Boolean(manualChecks.confirm_storage),
    },
    {
      id: 'scan_first_five',
      title: 'Scan your first 5 cards',
      description: 'Use your camera or upload photos to identify and price singles automatically.',
      targetView: 'scanning',
      actionLabel: 'Open Scanner',
      autoCompleted: hasFiveScanned,
      completed: hasFiveScanned || Boolean(manualChecks.scan_first_five),
      progressText: `${Math.min(5, scannedCardsProgress)} / 5`,
    },
    {
      id: 'review_price_rules',
      title: 'Review your price rules',
      description: 'Set channel fees and margin guardrails so every listing stays profitable.',
      targetView: 'price_rules',
      actionLabel: 'Price Rules',
      autoCompleted: hasPriceRules,
      completed: hasPriceRules || Boolean(manualChecks.review_price_rules),
    },
  ];
}

export function computeTrendSeries(
  workspace: TenantWorkspace,
  timeframe: DashboardTimeframe,
  nowMs: number = Date.now(),
): {
  points: TrendPoint[];
  totals: Record<DashboardTrendMetric, number>;
  hasDataByMetric: Record<DashboardTrendMetric, boolean>;
} {
  const days = timeframe === '7d' ? 7 : timeframe === '30d' ? 30 : 90;
  const today = startOfLocalDay(new Date(nowMs));

  const bucketMap = new Map<string, TrendPoint>();
  const orderedKeys: string[] = [];

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const d = new Date(today.getTime() - offset * 86_400_000);
    const key = toDayKey(d);
    orderedKeys.push(key);
    bucketMap.set(key, {
      key,
      label: formatShortDay(d),
      fullDate: d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
      revenue: 0,
      net_profit: 0,
      cards_added: 0,
    });
  }

  const itemMap = new Map(workspace.inventoryItems.map((i) => [i.id, i]));
  const cogsByOrderId = new Map<string, number>();
  for (const line of workspace.orderItems) {
    const inv = line.inventory_item_id ? itemMap.get(line.inventory_item_id) : undefined;
    const lineCost = (inv?.cost_basis ?? 0) * line.quantity;
    cogsByOrderId.set(line.order_id, (cogsByOrderId.get(line.order_id) ?? 0) + lineCost);
  }

  let hasSalesInWindow = false;
  let hasCardsAddedInWindow = false;

  for (const order of workspace.orders) {
    if (order.status !== 'paid' && order.status !== 'packed' && order.status !== 'shipped') {
      continue;
    }
    const ts = new Date(order.ordered_at);
    if (!Number.isFinite(ts.getTime())) {
      continue;
    }
    const key = toDayKey(startOfLocalDay(ts));
    const bucket = bucketMap.get(key);
    if (!bucket) {
      continue;
    }
    const orderCogs = cogsByOrderId.get(order.id) ?? 0;
    const profit = order.total_amount - order.fee_amount - orderCogs;
    bucket.revenue = roundMoney(bucket.revenue + order.total_amount);
    bucket.net_profit = roundMoney(bucket.net_profit + profit);
    hasSalesInWindow = true;
  }

  for (const item of workspace.inventoryItems) {
    const ts = new Date(item.created_at);
    if (!Number.isFinite(ts.getTime())) {
      continue;
    }
    const key = toDayKey(startOfLocalDay(ts));
    const bucket = bucketMap.get(key);
    if (!bucket) {
      continue;
    }
    bucket.cards_added += Math.max(1, item.quantity);
    hasCardsAddedInWindow = true;
  }

  const points = orderedKeys.map((k) => bucketMap.get(k)!);
  const totals: Record<DashboardTrendMetric, number> = {
    revenue: roundMoney(points.reduce((s, p) => s + p.revenue, 0)),
    net_profit: roundMoney(points.reduce((s, p) => s + p.net_profit, 0)),
    cards_added: points.reduce((s, p) => s + p.cards_added, 0),
  };

  return {
    points,
    totals,
    hasDataByMetric: {
      revenue: hasSalesInWindow,
      net_profit: hasSalesInWindow,
      cards_added: hasCardsAddedInWindow,
    },
  };
}

export function computeGameSnapshot(workspace: TenantWorkspace): GameSnapshotSlice[] {
  const byCat = new Map<string, {value: number; units: number}>();
  for (const item of workspace.inventoryItems) {
    if (item.status === 'archived') {
      continue;
    }
    const existing = byCat.get(item.category) ?? {value: 0, units: 0};
    existing.value = roundMoney(existing.value + item.quantity * item.list_price);
    existing.units += item.quantity;
    byCat.set(item.category, existing);
  }

  const entries = Array.from(byCat.entries())
    .filter(([, stats]) => stats.value > 0 || stats.units > 0)
    .sort((a, b) => b[1].value - a[1].value || b[1].units - a[1].units);

  const totalValue = entries.reduce((sum, [, s]) => sum + s.value, 0);
  const totalUnits = entries.reduce((sum, [, s]) => sum + s.units, 0);

  return entries.map(([category, stats], idx) => ({
    category,
    shortName: SHORT_GAME_LABELS[category] ?? category,
    value: stats.value,
    units: stats.units,
    valuePct: totalValue > 0 ? Math.round((stats.value / totalValue) * 100) : 0,
    unitsPct: totalUnits > 0 ? Math.round((stats.units / totalUnits) * 100) : 0,
    color: GAME_CHART_COLORS[idx % GAME_CHART_COLORS.length],
  }));
}

/**
 * Groups game snapshot slices beyond `maxPrimary` into an "Other" bucket and
 * reconciles rounding so legend percentages always sum to 100%.
 */
export function groupGameSnapshotWithOther(
  slices: GameSnapshotSlice[],
  maxPrimary: number = 5,
): GameSnapshotSlice[] {
  if (slices.length === 0) {
    return [];
  }

  const totalValue = slices.reduce((sum, s) => sum + s.value, 0);
  const totalUnits = slices.reduce((sum, s) => sum + s.units, 0);

  if (slices.length <= maxPrimary) {
    const cloned = slices.map((s) => ({...s}));
    if (totalValue > 0) {
      const valueSum = cloned.reduce((sum, s) => sum + s.valuePct, 0);
      if (valueSum !== 100) {
        cloned[0].valuePct = Math.max(0, cloned[0].valuePct + (100 - valueSum));
      }
    }
    if (totalUnits > 0) {
      const unitsSum = cloned.reduce((sum, s) => sum + s.unitsPct, 0);
      if (unitsSum !== 100) {
        cloned[0].unitsPct = Math.max(0, cloned[0].unitsPct + (100 - unitsSum));
      }
    }
    return cloned;
  }

  const primary = slices.slice(0, maxPrimary).map((s) => ({...s}));
  const rest = slices.slice(maxPrimary);

  const otherValue = roundMoney(rest.reduce((sum, s) => sum + s.value, 0));
  const otherUnits = rest.reduce((sum, s) => sum + s.units, 0);
  const primaryValuePct = primary.reduce((sum, s) => sum + s.valuePct, 0);
  const primaryUnitsPct = primary.reduce((sum, s) => sum + s.unitsPct, 0);

  primary.push({
    category: 'Other',
    shortName: 'Other',
    value: otherValue,
    units: otherUnits,
    valuePct: totalValue > 0 ? Math.max(0, 100 - primaryValuePct) : 0,
    unitsPct: totalUnits > 0 ? Math.max(0, 100 - primaryUnitsPct) : 0,
    color: '#94A3B8', // slate-400
  });

  return primary;
}

export function computeCardPipeline(workspace: TenantWorkspace): PipelineStage[] {
  const sessionScanTotal = workspace.scanSessions.reduce(
    (sum, sess) => sum + Math.max(0, sess.total_scanned),
    0,
  );
  const scannedCount = Math.max(workspace.scanItems.length, sessionScanTotal);
  const needsReviewCount = workspace.scanItems.filter((i) => i.status === 'manual_review').length;
  const inStorageCount = workspace.inventoryItems
    .filter((i) => i.status === 'in_stock' || i.status === 'reserved')
    .reduce((sum, i) => sum + i.quantity, 0);
  const listedCount = workspace.marketplaceListings
    .filter((l) => l.status === 'active')
    .reduce((sum, l) => sum + Math.max(1, l.listed_quantity), 0);

  const validOrderIds = new Set(
    workspace.orders
      .filter((o) => o.status === 'paid' || o.status === 'packed' || o.status === 'shipped')
      .map((o) => o.id),
  );
  const soldUnits = workspace.orderItems
    .filter((line) => validOrderIds.has(line.order_id))
    .reduce((sum, line) => sum + line.quantity, 0);
  const soldCount = soldUnits > 0 ? soldUnits : validOrderIds.size;

  return [
    {
      id: 'scanned',
      label: 'Scanned',
      count: scannedCount,
      unitLabel: scannedCount === 1 ? 'card' : 'cards',
      targetView: 'scanning',
    },
    {
      id: 'needs_review',
      label: 'Needs Review',
      count: needsReviewCount,
      unitLabel: needsReviewCount === 1 ? 'card' : 'cards',
      targetView: 'scanning',
      preset: {scanningNeedsReview: true},
    },
    {
      id: 'in_storage',
      label: 'In Storage',
      count: inStorageCount,
      unitLabel: inStorageCount === 1 ? 'copy' : 'copies',
      targetView: 'inventory',
      preset: {inventoryStatus: 'in_stock'},
    },
    {
      id: 'listed',
      label: 'Listed',
      count: listedCount,
      unitLabel: listedCount === 1 ? 'listing' : 'listings',
      targetView: 'listings',
    },
    {
      id: 'sold',
      label: 'Sold',
      count: soldCount,
      unitLabel: soldCount === 1 ? 'card' : 'cards',
      targetView: 'orders',
    },
  ];
}

export function computeTodayActionQueue(
  workspace: TenantWorkspace,
  formatCurrencyFn: (amount: number) => string,
): ActionQueueItem[] {
  const queue: ActionQueueItem[] = [];

  // 1. Failed marketplace syncs (highest urgency)
  const failedSyncs = workspace.syncQueue.filter((q) => q.status === 'dead_letter');
  for (const job of failedSyncs.slice(0, 2)) {
    const channelName = job.platform.charAt(0).toUpperCase() + job.platform.slice(1);
    queue.push({
      id: `sync-${job.id}`,
      severity: 'critical',
      categoryLabel: 'Storefront Sync',
      title: `${channelName} update failed`,
      detail: job.last_error || 'Retry the channel update to keep stock counts aligned.',
      ctaLabel: 'Fix Sync',
      targetView: 'action_center',
    });
  }

  // 2. Open orders waiting to ship
  const openOrders = workspace.orders.filter(
    (o) => o.status === 'pending' || o.status === 'paid',
  );
  if (openOrders.length > 0) {
    const openTotal = roundMoney(openOrders.reduce((s, o) => s + o.total_amount, 0));
    queue.push({
      id: 'open-orders',
      severity: 'action',
      categoryLabel: 'Orders to Pull',
      title:
        openOrders.length === 1
          ? `1 order waiting to ship (${formatCurrencyFn(openTotal)})`
          : `${openOrders.length} orders waiting to ship (${formatCurrencyFn(openTotal)})`,
      detail: `Latest from ${openOrders[0].buyer_name || 'customer'} · Ready for pull sheet.`,
      ctaLabel: 'Open Pull Sheet',
      targetView: 'orders',
      preset: {ordersStatus: 'open'},
    });
  }

  // 3. Cards missing a price
  const unpriced = findUnpricedItems(workspace.inventoryItems);
  if (unpriced.length > 0) {
    queue.push({
      id: 'missing-price',
      severity: 'warning',
      categoryLabel: 'Missing Price',
      title:
        unpriced.length === 1
          ? `1 card needs a list price`
          : `${unpriced.length} cards need a list price`,
      detail: `Set a price for ${unpriced[0].title} and other unpriced stock before listing.`,
      ctaLabel: 'Set Prices',
      targetView: 'action_center',
      preset: {tab: 'cleanup'},
    });
  }

  // 4. Scans waiting for review
  const reviewScans = workspace.scanItems.filter((s) => s.status === 'manual_review');
  if (reviewScans.length > 0) {
    queue.push({
      id: 'scan-review',
      severity: 'warning',
      categoryLabel: 'Scan Review',
      title:
        reviewScans.length === 1
          ? `1 scanned card waiting for confirmation`
          : `${reviewScans.length} scanned cards waiting for confirmation`,
      detail: `Check ${reviewScans[0].title} before adding it to live inventory.`,
      ctaLabel: 'Review Scans',
      targetView: 'action_center',
    });
  }

  // 5. Pending buylist quotes
  const pendingBuylists = FEATURES.buylistEnabled
    ? workspace.buylistSessions.filter(
        (s) => s.status === 'draft' || s.status === 'quoted',
      )
    : [];
  if (pendingBuylists.length > 0) {
    const first = pendingBuylists[0];
    queue.push({
      id: `buylist-${first.id}`,
      severity: 'info',
      categoryLabel: 'Buylist Quote',
      title:
        pendingBuylists.length === 1
          ? `Pending trade-in quote ${first.reference_code}`
          : `${pendingBuylists.length} pending trade-in quotes`,
      detail: first.customer_name
        ? `${first.customer_name} · Cash offer ${formatCurrencyFn(first.total_cash_offer)}`
        : `Cash offer ${formatCurrencyFn(first.total_cash_offer)} awaiting counter approval.`,
      ctaLabel: 'Open Buylist',
      targetView: 'buylist',
    });
  }

  // 6. Pending price suggestions (fill remaining slots up to 5)
  const pendingProposals = workspace.repricingProposals.filter((p) => p.status === 'pending');
  if (pendingProposals.length > 0 && queue.length < 5) {
    queue.push({
      id: 'price-proposals',
      severity: 'info',
      categoryLabel: 'Price Suggestions',
      title:
        pendingProposals.length === 1
          ? '1 price suggestion ready to review'
          : `${pendingProposals.length} price suggestions ready to review`,
      detail: 'Approve fee-adjusted updates to stay competitive without cutting margin.',
      ctaLabel: 'Review Prices',
      targetView: 'action_center',
    });
  }

  return queue.slice(0, 5);
}

export function computeMonthlyScanAllowance(
  workspace: TenantWorkspace,
  nowDate: Date = new Date(),
): MonthlyScanAllowance {
  if (workspace.billing) {
    const summary = getBillingUsageSummary(workspace.billing, nowDate.getTime());
    const limit = summary.monthlyCap + summary.bonusBalance;
    const used = summary.scansUsed;
    const remaining = summary.totalRemaining;
    const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
    let status: MonthlyScanAllowance['status'] = 'healthy';
    if (summary.isPaused || percent >= 95) {
      status = 'critical';
    } else if (summary.isAt80Pct || percent >= 80) {
      status = 'warning';
    }
    return {
      planTier: summary.plan.legacyTier,
      planLabel: summary.plan.name,
      used,
      limit,
      remaining,
      percent,
      status,
    };
  }

  const planTier = workspace.organization.plan_tier;
  const planMeta = PLAN_MONTHLY_SCAN_LIMITS[planTier] ?? PLAN_MONTHLY_SCAN_LIMITS.starter;
  const currentYear = nowDate.getFullYear();
  const currentMonth = nowDate.getMonth();

  const isThisMonth = (iso: string): boolean => {
    const d = new Date(iso);
    return (
      Number.isFinite(d.getTime()) &&
      d.getFullYear() === currentYear &&
      d.getMonth() === currentMonth
    );
  };

  const scanItemsThisMonth = workspace.scanItems.filter((item) => isThisMonth(item.created_at)).length;
  const sessionScansThisMonth = workspace.scanSessions
    .filter((sess) => isThisMonth(sess.created_at))
    .reduce((sum, sess) => sum + Math.max(0, sess.total_scanned), 0);

  const used = Math.max(scanItemsThisMonth, sessionScansThisMonth);
  const limit = planMeta.limit;
  const remaining = Math.max(0, limit - used);
  const percent = Math.min(100, Math.round((used / limit) * 100));

  let status: MonthlyScanAllowance['status'] = 'healthy';
  if (percent >= 95) {
    status = 'critical';
  } else if (percent >= 80) {
    status = 'warning';
  }

  return {
    planTier,
    planLabel: planMeta.label,
    used,
    limit,
    remaining,
    percent,
    status,
  };
}

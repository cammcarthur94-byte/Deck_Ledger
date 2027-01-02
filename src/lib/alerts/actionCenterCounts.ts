import {FEATURES} from '@/src/config/features';
import {
  DEFAULT_PRICE_VARIANCE_THRESHOLD,
  findAgingDeadStock,
  scanCatalogPriceOutliers,
  type AgingDeadStockItem,
  type PriceGuardWarning,
} from '@/src/lib/catalog/intelligence';
import type {AgingThresholdDays} from '@/src/lib/catalog/inventoryHealth';
import {
  findDuplicateGroups,
  findMissingCostItems,
  findMissingLocationItems,
} from '@/src/lib/inventory/cleanup';
import type {
  BuylistSession,
  InventoryItem,
  Order,
  RepricingProposal,
  ScanItem,
  TenantWorkspace,
} from '@/src/types/domain';

export const DEFAULT_ACTION_CENTER_AGING_DAYS: AgingThresholdDays = 60;

export interface PriceOutlierEntry {
  item: InventoryItem;
  warning: PriceGuardWarning;
}

export interface ActionCenterCountsResult {
  manualReviewItems: ScanItem[];
  pendingProposals: RepricingProposal[];
  failedSyncJobs: TenantWorkspace['syncQueue'];
  pendingChannelSyncJobs: TenantWorkspace['syncQueue'];
  openOrdersAlertKey: string;
  openOrders: Order[];
  errorConnsAlertKey: string;
  errorConnections: TenantWorkspace['marketplaceConnections'];
  pendingBuylists: BuylistSession[];
  priceOutlierEntries: PriceOutlierEntry[];
  agingStock: AgingDeadStockItem[];
  urgentCount: number;
  cleanupCount: number;
  pricingCount: number;
  totalCount: number;
}

/**
 * Computes the Action Center items and badge counts consistently for both
 * the global navigation badges (TopBar/Sidebar) and the Action Center view tabs.
 */
export function getActionCenterCounts(
  workspace: TenantWorkspace,
  dismissedIds: Set<string>,
  agingDays: AgingThresholdDays = DEFAULT_ACTION_CENTER_AGING_DAYS,
): ActionCenterCountsResult {
  const rawManualReviewItems = workspace.scanItems.filter((i) => i.status === 'manual_review');
  const pendingProposals = workspace.repricingProposals.filter((p) => p.status === 'pending');
  const rawFailedSyncJobs = workspace.syncQueue.filter((q) => q.status === 'dead_letter');
  const rawPendingChannelSyncJobs = workspace.syncQueue.filter(
    (q) => q.status === 'queued' || q.status === 'retrying' || q.status === 'processing',
  );
  const rawOpenOrders = workspace.orders.filter(
    (o) => o.status === 'pending' || o.status === 'paid',
  );
  const rawErrorConnections = workspace.marketplaceConnections.filter((c) => {
    if (c.status === 'error') return true;
    if (c.status === 'disconnected') return false;
    const expiresMs = c.token_expires_at ? Date.parse(c.token_expires_at) : NaN;
    return Number.isFinite(expiresMs) && expiresMs <= Date.now();
  });
  const rawPendingBuylists = FEATURES.buylistEnabled
    ? workspace.buylistSessions.filter(
        (s) => s.status === 'draft' || s.status === 'quoted',
      )
    : [];

  const openOrdersAlertKey =
    rawOpenOrders.length > 0
      ? `open_orders:${rawOpenOrders
          .map((o) => o.id)
          .sort()
          .join(',')}`
      : '';
  const errorConnsAlertKey =
    rawErrorConnections.length > 0
      ? `expired_conn:${rawErrorConnections
          .map((c) => c.id)
          .sort()
          .join(',')}`
      : '';

  const openOrders =
    openOrdersAlertKey && !dismissedIds.has(openOrdersAlertKey) ? rawOpenOrders : [];
  const errorConnections =
    errorConnsAlertKey && !dismissedIds.has(errorConnsAlertKey) ? rawErrorConnections : [];
  const failedSyncJobs = rawFailedSyncJobs.filter(
    (job) => !dismissedIds.has(`sync_job:${job.id}`),
  );
  const pendingChannelSyncJobs = rawPendingChannelSyncJobs.filter(
    (job) => !dismissedIds.has(`sync_job:${job.id}`),
  );
  const manualReviewItems = rawManualReviewItems.filter(
    (item) => !dismissedIds.has(`scan_review:${item.id}`),
  );
  const pendingBuylists = rawPendingBuylists.filter(
    (s) => !dismissedIds.has(`buylist:${s.id}`),
  );

  const priceOutliers = scanCatalogPriceOutliers(
    workspace.inventoryItems,
    DEFAULT_PRICE_VARIANCE_THRESHOLD,
  );
  const priceOutlierEntries = Object.entries(priceOutliers)
    .map(([itemId, warning]) => ({
      item: workspace.inventoryItems.find((i) => i.id === itemId),
      warning,
    }))
    .filter(
      (entry): entry is PriceOutlierEntry =>
        Boolean(entry.item) && !dismissedIds.has(`price_guard:${entry.item!.id}`),
    );

  const agingStock = findAgingDeadStock(workspace.inventoryItems, agingDays);

  const urgentCount =
    failedSyncJobs.length +
    pendingChannelSyncJobs.length +
    errorConnections.length +
    openOrders.length +
    pendingBuylists.length +
    priceOutlierEntries.length +
    manualReviewItems.length;

  const cleanupCount =
    agingStock.length +
    findMissingCostItems(workspace.inventoryItems).length +
    findMissingLocationItems(workspace.inventoryItems).length +
    findDuplicateGroups(workspace.inventoryItems).length;

  const pricingCount =
    pendingProposals.length +
    (workspace.pendingPriceChanges ?? []).filter((p) => p.status === 'pending').length;

  return {
    manualReviewItems,
    pendingProposals,
    failedSyncJobs,
    pendingChannelSyncJobs,
    openOrdersAlertKey,
    openOrders,
    errorConnsAlertKey,
    errorConnections,
    pendingBuylists,
    priceOutlierEntries,
    agingStock,
    urgentCount,
    cleanupCount,
    pricingCount,
    totalCount: urgentCount + cleanupCount + pricingCount,
  };
}

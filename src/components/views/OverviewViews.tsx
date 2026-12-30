import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Gavel,
  Layers,
  PackageCheck,
  PackagePlus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  TrendingDown,
  X,
} from 'lucide-react';
import {useMemo, useRef, useState, type ReactNode} from 'react';
import {FEATURES} from '@/src/config/features';
import {useToast} from '@/src/components/ui/ToastProvider';
import {AnalyticsView, type NavigationPresetFilter} from '@/src/components/views/AnalyticsView';
import {DashboardView} from '@/src/components/views/DashboardView';
import {
  DEFAULT_ACTION_CENTER_AGING_DAYS,
  getActionCenterCounts,
} from '@/src/lib/alerts/actionCenterCounts';
import {useDismissedAlerts} from '@/src/lib/alerts/dismissedAlerts';
import {findAgingDeadStock} from '@/src/lib/catalog/intelligence';
import {
  AGING_THRESHOLDS,
  DEFAULT_AGING_MARKDOWN_RULES,
  type AgingBulkAction,
  type AgingThresholdDays,
} from '@/src/lib/catalog/inventoryHealth';
import {formatMoney, getOrgCurrencyContext} from '@/src/lib/currency';
import type {PriceDriftListingItem} from '@/src/lib/pricing/calculateListingPrice';
import type {InventoryItem, ListingBatch, NavViewId, TenantWorkspace} from '@/src/types/domain';

export type ActionCenterTab = 'alerts' | 'cleanup' | 'pricing';

export type AgingStockActionType =
  | 'step_down_10'
  | 'step_down_15'
  | 'bundle_lot'
  | 'move_trade_in';

interface OverviewViewsProps {
  view: 'dashboard' | 'action_center' | 'analytics';
  workspace: TenantWorkspace;
  actionCenterTab?: ActionCenterTab;
  onActionCenterTabChange?: (tab: ActionCenterTab) => void;
  cleanupContent?: ReactNode;
  onNavigate: (view: NavViewId, preset?: NavigationPresetFilter) => void;
  onOpenAddInventory?: () => void;
  onApproveProposal: (proposalId: string) => Promise<void>;
  onRejectProposal: (proposalId: string) => Promise<void>;
  onConfirmScanItem: (scanItemId: string) => Promise<void>;
  onRetrySyncJob?: (jobId: string) => Promise<void>;
  onAgingStockAction?: (item: InventoryItem, action: AgingStockActionType) => Promise<void>;
  onBulkAgingAction?: (items: InventoryItem[], action: AgingBulkAction) => Promise<void>;
  onApplyTieredAgingRules?: () => Promise<number>;
  onOpenBundleBuilder?: (initialItemIds?: string[]) => void;
  onFixPriceGuardOutlier?: (item: InventoryItem, targetPrice: number) => Promise<void>;
  onOpenBulkListing?: (items: InventoryItem[]) => void;
  onSyncPriceDrift?: (drifted: PriceDriftListingItem[]) => Promise<void>;
  onRetryBatchFailedJobs?: (batch: ListingBatch) => Promise<void>;
  onAutoPriceAll?: () => Promise<number | void>;
  onApprovePendingPriceChanges?: (changeIds: string[]) => Promise<Array<{changeId: string; itemId: string; oldPrice: number}>>;
  onRejectPendingPriceChanges?: (changeIds: string[]) => Promise<void>;
  onUndoApprovedPriceChanges?: (items: Array<{changeId: string; itemId: string; oldPrice: number}>) => Promise<void>;
}

export function OverviewViews({
  view,
  workspace,
  actionCenterTab = 'alerts',
  onActionCenterTabChange,
  cleanupContent,
  onNavigate,
  onOpenAddInventory,
  onApproveProposal,
  onRejectProposal,
  onConfirmScanItem,
  onRetrySyncJob,
  onAgingStockAction,
  onBulkAgingAction,
  onApplyTieredAgingRules,
  onOpenBundleBuilder,
  onFixPriceGuardOutlier,
  onOpenBulkListing,
  onSyncPriceDrift,
  onRetryBatchFailedJobs,
  onAutoPriceAll,
  onApprovePendingPriceChanges,
  onRejectPendingPriceChanges,
  onUndoApprovedPriceChanges,
}: OverviewViewsProps) {
  const {pushToast} = useToast();
  const currency = getOrgCurrencyContext(workspace.organization).baseCurrency;
  const {dismissedIds, dismissedCount, dismissAlert, dismissAlerts, restoreAll} =
    useDismissedAlerts(workspace.organization.id);
  const [agingThreshold, setAgingThreshold] = useState<AgingThresholdDays>(
    DEFAULT_ACTION_CENTER_AGING_DAYS,
  );
  const [agingRulesExpanded, setAgingRulesExpanded] = useState(false);
  const [selectedAgingIds, setSelectedAgingIds] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selectedPendingIds, setSelectedPendingIds] = useState<Set<string>>(() => new Set());
  const [pendingBusy, setPendingBusy] = useState(false);
  const lastPendingIdxRef = useRef<number | null>(null);

  const agingCountsByThreshold = useMemo(
    () => ({
      60: findAgingDeadStock(workspace.inventoryItems, 60).length,
      90: findAgingDeadStock(workspace.inventoryItems, 90).length,
      180: findAgingDeadStock(workspace.inventoryItems, 180).length,
    }),
    [workspace.inventoryItems],
  );

  const {
    manualReviewItems,
    pendingProposals,
    failedSyncJobs,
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
  } = useMemo(
    () => getActionCenterCounts(workspace, dismissedIds, agingThreshold),
    [workspace, dismissedIds, agingThreshold],
  );

  if (view === 'dashboard') {
    return (
      <DashboardView
        workspace={workspace}
        onNavigate={onNavigate}
        onOpenAddInventory={onOpenAddInventory ?? (() => onNavigate('inventory'))}
        onOpenBulkListing={onOpenBulkListing}
        onSyncPriceDrift={onSyncPriceDrift}
        onRetryBatchFailedJobs={onRetryBatchFailedJobs}
        onAutoPriceAll={onAutoPriceAll}
      />
    );
  }

  if (view === 'action_center') {
    const tabs: Array<{id: ActionCenterTab; label: string; count: number}> = [
      {id: 'alerts', label: 'Urgent Alerts', count: urgentCount},
      {id: 'cleanup', label: 'Inventory Cleanup', count: cleanupCount},
      {id: 'pricing', label: 'Pending Price Changes', count: pricingCount},
    ];
    const activeIndex = Math.max(0, tabs.findIndex((t) => t.id === actionCenterTab));

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Action Center</h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Resolve urgent storefront alerts, clean up aging or unpriced stock, and approve queued price updates.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {actionCenterTab === 'alerts' && urgentCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  const allIds: string[] = [];
                  if (openOrdersAlertKey) allIds.push(openOrdersAlertKey);
                  if (errorConnsAlertKey) allIds.push(errorConnsAlertKey);
                  for (const job of failedSyncJobs) allIds.push(`sync_job:${job.id}`);
                  for (const {item} of priceOutlierEntries) allIds.push(`price_guard:${item.id}`);
                  for (const item of manualReviewItems) allIds.push(`scan_review:${item.id}`);
                  for (const s of pendingBuylists) allIds.push(`buylist:${s.id}`);
                  dismissAlerts(allIds);
                  pushToast({
                    tone: 'success',
                    title: 'Alerts cleared',
                    description: 'Dismissed alerts stay hidden across logins.',
                    action: {
                      label: 'Undo',
                      onClick: () => {
                        restoreAll();
                        pushToast({
                          tone: 'info',
                          title: 'Dismissed alerts restored',
                        });
                      },
                    },
                  });
                }}
                className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap motion-safe:transition-colors"
              >
                <X className="h-3.5 w-3.5 text-slate-500" />
                <span>Clear All Alerts</span>
              </button>
            )}
            {dismissedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  restoreAll();
                  pushToast({
                    tone: 'info',
                    title: 'Dismissed alerts restored',
                  });
                }}
                className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 whitespace-nowrap motion-safe:transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Restore ({dismissedCount})</span>
              </button>
            )}
            <div
              role="tablist"
              aria-label="Action Center tabs"
              className="relative flex flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar rounded-full bg-slate-100 p-1 max-w-full"
            >
            {tabs.map((tab, idx) => {
              const active = activeIndex === idx;
              return (
                <button
                  key={tab.id}
                  id={`ac-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`ac-panel-${tab.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => onActionCenterTabChange?.(tab.id)}
                  onKeyDown={(e) => {
                    let nextIdx: number | null = null;
                    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
                    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
                    else if (e.key === 'Home') nextIdx = 0;
                    else if (e.key === 'End') nextIdx = tabs.length - 1;
                    if (nextIdx !== null) {
                      e.preventDefault();
                      const nextTab = tabs[nextIdx];
                      onActionCenterTabChange?.(nextTab.id);
                      document.getElementById(`ac-tab-${nextTab.id}`)?.focus();
                    }
                  }}
                  className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 motion-safe:transition-all motion-safe:duration-200 ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                      active
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-200/70 text-slate-700'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
            </div>
          </div>
        </div>

        {actionCenterTab === 'alerts' && (
          <div
            id="ac-panel-alerts"
            role="tabpanel"
            aria-labelledby="ac-tab-alerts"
            className="animate-page-enter space-y-6"
          >
            {urgentCount === 0 && (
              <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-8 text-center space-y-2.5">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <Check className="h-5 w-5" />
                </div>
                <div className="text-sm font-semibold text-slate-900">
                  All caught up — nothing needs your attention right now.
                </div>
                <p className="text-xs text-slate-500">
                  New orders, sync errors, or scan reviews will appear here automatically.
                </p>
                {dismissedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => restoreAll()}
                    className="mt-1 inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Restore {dismissedCount} dismissed {dismissedCount === 1 ? 'alert' : 'alerts'}</span>
                  </button>
                )}
              </div>
            )}

            {openOrders.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-blue-200 bg-blue-50/60 px-5 py-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700">
                    <PackageCheck className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {openOrders.length} {openOrders.length === 1 ? 'order' : 'orders'} waiting to pull &amp; ship
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Open the slot-sorted Pull Sheet to pack and mark orders shipped.
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('orders', {ordersStatus: 'open'})}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap motion-safe:transition-colors"
                  >
                    <span>Open Orders</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss open orders alert"
                    title="Dismiss alert"
                    onClick={() => dismissAlert(openOrdersAlertKey)}
                    className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] items-center justify-center rounded-xl border border-blue-200 bg-white/80 text-slate-500 hover:bg-white hover:text-slate-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {pendingBuylists.map((sess) => (
              <div
                key={sess.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 px-5 py-4"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Pending trade-in quote {sess.reference_code}
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {sess.customer_name
                        ? `${sess.customer_name} · Cash offer ${formatMoney(sess.total_cash_offer, currency)}`
                        : `Cash offer ${formatMoney(sess.total_cash_offer, currency)} awaiting counter approval.`}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('buylist')}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap motion-safe:transition-colors"
                  >
                    <span>Open Buylist</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Dismiss buylist quote ${sess.reference_code}`}
                    title="Dismiss alert"
                    onClick={() => dismissAlert(`buylist:${sess.id}`)}
                    className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-slate-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}

            {errorConnections.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50/70 px-5 py-4">
                <div className="flex items-center gap-3">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  <div className="text-sm text-amber-900">
                    <span className="font-semibold">
                      {errorConnections.map((c) => c.platform.toUpperCase()).join(', ')} connection expired.
                    </span>{' '}
                    Reconnect in Marketplaces to resume syncing.
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('marketplaces')}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 whitespace-nowrap"
                  >
                    <span>Fix Connection</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss connection alert"
                    title="Dismiss alert"
                    onClick={() => dismissAlert(errorConnsAlertKey)}
                    className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] items-center justify-center rounded-xl border border-amber-200 bg-white/80 text-amber-700 hover:bg-white hover:text-amber-900"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {failedSyncJobs.length > 0 && (
              <div className="rounded-2xl border border-red-200 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden">
                <div className="flex items-center justify-between border-b border-red-100 bg-red-50/70 px-5 py-4">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-red-600" />
                    <h2 className="text-sm font-semibold text-red-900">
                      Needs Attention — Marketplace Sync Failed ({failedSyncJobs.length})
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('marketplaces')}
                    className="text-xs font-semibold text-red-700 hover:underline whitespace-nowrap"
                  >
                    Open Sync Queue
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {failedSyncJobs.map((job) => (
                    <div
                      key={job.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
                    >
                      <div>
                        <div className="text-sm font-medium text-slate-900">
                          {job.platform.toUpperCase()} · {job.operation.replace(/_/g, ' ')} ({String(job.payload?.sku ?? '')})
                        </div>
                        <div className="text-xs text-red-700 mt-0.5">
                          {(job.last_error ?? '').includes('429')
                            ? `${job.platform.toUpperCase()} is busy right now — tap Retry to push this update again.`
                            : (job.last_error ?? '').toLowerCase().includes('backoff')
                              ? `Couldn't reach ${job.platform.toUpperCase()} automatically — check your connection or retry.`
                              : job.last_error || `Sync paused for ${job.platform.toUpperCase()}.`}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {onRetrySyncJob && (
                          <button
                            type="button"
                            onClick={() => {
                              void onRetrySyncJob(job.id)
                                .then(() =>
                                  pushToast({
                                    tone: 'success',
                                    title: 'Sync retried',
                                    description: `Re-sent update to ${job.platform.toUpperCase()}.`,
                                  }),
                                )
                                .catch((err) =>
                                  pushToast({
                                    tone: 'error',
                                    title: 'Sync retry failed',
                                    description: err instanceof Error ? err.message : 'Please try again.',
                                  }),
                                );
                            }}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 whitespace-nowrap"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Retry Sync</span>
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Dismiss sync alert for ${job.platform.toUpperCase()}`}
                          title="Dismiss alert"
                          onClick={() => dismissAlert(`sync_job:${job.id}`)}
                          className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Duplicate & Reprint Price Guard (40%+ variance) */}
            <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Duplicate &amp; Reprint Price Guard ({priceOutlierEntries.length})
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Flags cards priced 40% or more below or above matching copies in your shop to catch decimal slips or promo mix-ups.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('inventory')}
                  className="text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap"
                >
                  Review in Inventory
                </button>
              </div>
              {priceOutlierEntries.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">
                  No price outliers detected. All copies are within 40% of matching cards and market benchmarks.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {priceOutlierEntries.map(({item, warning}) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
                    >
                      <div>
                        <div className="text-sm font-medium text-slate-900">
                          {item.title}{' '}
                          <span className="tabular-nums text-xs text-slate-500">
                            ({item.sku} · {item.condition})
                          </span>
                        </div>
                        <div className="text-xs text-amber-800 mt-0.5">{warning.message}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="text-right tabular-nums text-xs">
                          <div className="text-amber-700 font-semibold">
                            Current: {formatMoney(item.list_price, currency)}
                          </div>
                          <div className="text-slate-600">
                            Reference: {formatMoney(warning.siblingMedian, currency)}
                          </div>
                        </div>
                        {onFixPriceGuardOutlier && (
                          <button
                            type="button"
                            onClick={() => {
                              void onFixPriceGuardOutlier(item, warning.siblingMedian)
                                .then(() =>
                                  pushToast({
                                    tone: 'success',
                                    title: 'Price updated to match reference',
                                    description: `${item.title} set to ${formatMoney(warning.siblingMedian, currency)}.`,
                                  }),
                                )
                                .catch((err) =>
                                  pushToast({
                                    tone: 'error',
                                    title: 'Failed to update price',
                                    description: err instanceof Error ? err.message : 'Please try again.',
                                  }),
                                );
                            }}
                            className="rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap"
                          >
                            Match {formatMoney(warning.siblingMedian, currency)}
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Dismiss price guard alert for ${item.title}`}
                          title="Dismiss alert"
                          onClick={() => dismissAlert(`price_guard:${item.id}`)}
                          className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-4">
                <h2 className="text-sm font-semibold text-slate-900">
                  Scans Waiting for Review ({manualReviewItems.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Cards held back for a quick human check before adding to your live stock.
                </p>
              </div>
              {manualReviewItems.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">All scanned cards have been reviewed.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {manualReviewItems.map((item) => {
                    const confPct =
                      item.confidence > 1 ? Math.round(item.confidence) : Math.round(item.confidence * 100);
                    return (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
                      >
                        <div>
                          <div className="text-sm font-medium text-slate-900">{item.title}</div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            <span>{item.category}</span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span>
                              {item.set_name} #{item.card_number}
                            </span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span className="tabular-nums">Match confidence {confPct}%</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="tabular-nums text-sm font-semibold text-slate-900">
                            {formatMoney(item.estimated_price, currency)}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void onConfirmScanItem(item.id)
                                .then(() =>
                                  pushToast({
                                    tone: 'success',
                                    title: 'Card added to inventory',
                                    description: `${item.title} assigned to its next storage slot.`,
                                  }),
                                )
                                .catch((err) =>
                                  pushToast({
                                    tone: 'error',
                                    title: 'Failed to approve scan item',
                                    description: err instanceof Error ? err.message : 'Please try again.',
                                  }),
                                );
                            }}
                            className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                          >
                            Approve &amp; Add to Stock
                          </button>
                          <button
                            type="button"
                            aria-label={`Dismiss scan review alert for ${item.title}`}
                            title="Dismiss alert"
                            onClick={() => dismissAlert(`scan_review:${item.id}`)}
                            className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {actionCenterTab === 'cleanup' && (
          <div
            id="ac-panel-cleanup"
            role="tabpanel"
            aria-labelledby="ac-tab-cleanup"
            className="animate-page-enter space-y-3"
          >
            {/* Aging / Slow-Mover Markdown Rules & Bulk Recovery (60 / 90 / 180 days) */}
            {agingStock.length === 0 && !agingRulesExpanded ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-4 py-2.5 shadow-[0_1px_6px_-2px_rgba(15,23,42,0.05)]">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Clock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                  <span className="font-semibold text-slate-800">
                    Aging Stock &amp; Slow-Mover Rules (0)
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-slate-500">
                    No singles unsold for {agingThreshold}+ days
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAgingRulesExpanded(true)}
                    aria-expanded={false}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap motion-safe:transition-colors"
                  >
                    <span>Edit Rules</span>
                    <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                  </button>
                </div>
              </div>
            ) : (
            <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Aging Stock &amp; Slow-Mover Rules ({agingStock.length})
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Flag singles unsold past 60, 90, or 180 days with 1-click bulk markdowns, lot bundling, or liquidation.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {agingStock.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setAgingRulesExpanded(false)}
                      aria-expanded={true}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                    >
                      <span>Collapse</span>
                      <ChevronUp className="h-3.5 w-3.5 text-slate-500" />
                    </button>
                  )}
                  <div
                    role="group"
                    aria-label="Aging threshold days"
                    className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5"
                  >
                    {AGING_THRESHOLDS.map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => {
                          setAgingThreshold(days);
                          setSelectedAgingIds(new Set());
                        }}
                        className={`rounded-lg px-2.5 py-1 text-xs font-semibold tabular-nums motion-safe:transition-colors ${
                          agingThreshold === days
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {days}d+ ({agingCountsByThreshold[days]})
                      </button>
                    ))}
                  </div>

                  {onOpenBundleBuilder && (
                    <button
                      type="button"
                      onClick={() => onOpenBundleBuilder()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <PackagePlus className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Build Lot / Bundle</span>
                    </button>
                  )}

                  {onApplyTieredAgingRules && agingCountsByThreshold[60] > 0 && (
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => {
                        setBulkBusy(true);
                        void onApplyTieredAgingRules()
                          .then((count) =>
                            pushToast({
                              tone: count > 0 ? 'success' : 'info',
                              title:
                                count > 0
                                  ? `Applied aging rules to ${count} cards`
                                  : 'No additional markdowns needed',
                              description: '60d (-10%) · 90d (-15%) · 180d (-25%) rules evaluated.',
                            }),
                          )
                          .finally(() => setBulkBusy(false));
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      <TrendingDown className="h-3.5 w-3.5" />
                      <span>Apply 60/90/180d Rules</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Automated Rule Tiers Summary & Bulk Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-slate-600">
                  <span className="font-semibold text-slate-700">Markdown Rules:</span>
                  {DEFAULT_AGING_MARKDOWN_RULES.map((rule) => (
                    <span
                      key={rule.minDays}
                      className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium tabular-nums"
                    >
                      {rule.label}
                    </span>
                  ))}
                </div>

                {agingStock.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={
                          agingStock.length > 0 &&
                          agingStock.every((e) => selectedAgingIds.has(e.item.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedAgingIds(new Set(agingStock.map((x) => x.item.id)));
                          } else {
                            setSelectedAgingIds(new Set());
                          }
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                      />
                      <span>Select all ({agingStock.length})</span>
                    </label>

                    {selectedAgingIds.size > 0 && onBulkAgingAction && (
                      <div className="flex flex-wrap items-center gap-1.5 pl-2 border-l border-slate-200">
                        <span className="font-semibold text-emerald-700 tabular-nums">
                          {selectedAgingIds.size} selected:
                        </span>
                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => {
                            const items = agingStock
                              .filter((e) => selectedAgingIds.has(e.item.id))
                              .map((e) => e.item);
                            setBulkBusy(true);
                            void onBulkAgingAction(items, 'drop_10')
                              .then(() => {
                                setSelectedAgingIds(new Set());
                                pushToast({
                                  tone: 'success',
                                  title: `Dropped price -10% on ${items.length} cards`,
                                });
                              })
                              .catch((err) =>
                                pushToast({
                                  tone: 'error',
                                  title: 'Failed to apply bulk markdown',
                                  description: err instanceof Error ? err.message : 'Please try again.',
                                }),
                              )
                              .finally(() => setBulkBusy(false));
                          }}
                          className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                        >
                          Drop -10%
                        </button>
                        {onOpenBundleBuilder && (
                          <button
                            type="button"
                            onClick={() => onOpenBundleBuilder(Array.from(selectedAgingIds))}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <Layers className="h-3 w-3" />
                            <span>Bundle into Lot</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => {
                            const items = agingStock
                              .filter((e) => selectedAgingIds.has(e.item.id))
                              .map((e) => e.item);
                            setBulkBusy(true);
                            void onBulkAgingAction(items, 'liquidation')
                              .then(() => {
                                setSelectedAgingIds(new Set());
                                pushToast({
                                  tone: 'info',
                                  title: `Moved ${items.length} cards to Auction / Liquidation`,
                                  description: 'Applied -20% liquidation markdown and queued tag.',
                                });
                              })
                              .catch((err) =>
                                pushToast({
                                  tone: 'error',
                                  title: 'Failed to move cards to liquidation',
                                  description: err instanceof Error ? err.message : 'Please try again.',
                                }),
                              )
                              .finally(() => setBulkBusy(false));
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                        >
                          <Gavel className="h-3 w-3" />
                          <span>Move to Liquidation</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {agingStock.length === 0 ? (
                <div className="p-5 text-sm text-slate-500">
                  Great turnover! You have no singles sitting unsold for {agingThreshold}+ days.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {agingStock.map((entry) => (
                    <div
                      key={entry.item.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${entry.item.title}`}
                          checked={selectedAgingIds.has(entry.item.id)}
                          onChange={(e) => {
                            setSelectedAgingIds((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(entry.item.id);
                              else next.delete(entry.item.id);
                              return next;
                            });
                          }}
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                        />
                        <div>
                          <div className="text-sm font-medium text-slate-900">{entry.item.title}</div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            <span>{entry.item.category}</span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span>
                              {entry.item.set_name} #{entry.item.card_number}
                            </span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span className="tabular-nums font-semibold text-amber-700">
                              {entry.daysInInventory} days in stock
                            </span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              Current {formatMoney(entry.item.list_price, currency)}
                            </span>
                          </div>
                        </div>
                      </div>
                      {onAgingStockAction && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void onAgingStockAction(entry.item, 'step_down_10')
                                .then(() =>
                                  pushToast({
                                    tone: 'success',
                                    title: 'Markdown applied (-10%)',
                                    description: `${entry.item.title} updated to ${formatMoney(entry.suggestedStepDown10, currency)}.`,
                                  }),
                                )
                                .catch((err) =>
                                  pushToast({
                                    tone: 'error',
                                    title: 'Failed to apply markdown',
                                    description: err instanceof Error ? err.message : 'Please try again.',
                                  }),
                                );
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 whitespace-nowrap"
                          >
                            <TrendingDown className="h-3.5 w-3.5" />
                            <span>-10% ({formatMoney(entry.suggestedStepDown10, currency)})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void onAgingStockAction(entry.item, 'step_down_15')
                                .then(() =>
                                  pushToast({
                                    tone: 'success',
                                    title: 'Markdown applied (-15%)',
                                    description: `${entry.item.title} updated to ${formatMoney(entry.suggestedStepDown15, currency)}.`,
                                  }),
                                )
                                .catch((err) =>
                                  pushToast({
                                    tone: 'error',
                                    title: 'Failed to apply markdown',
                                    description: err instanceof Error ? err.message : 'Please try again.',
                                  }),
                                );
                            }}
                            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            -15% ({formatMoney(entry.suggestedStepDown15, currency)})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void onAgingStockAction(entry.item, 'bundle_lot')
                                .then(() =>
                                  pushToast({
                                    tone: 'info',
                                    title: 'Bundled into lot',
                                    description: `${entry.item.title} marked for bulk lot clearance.`,
                                  }),
                                )
                                .catch((err) =>
                                  pushToast({
                                    tone: 'error',
                                    title: 'Failed to bundle lot',
                                    description: err instanceof Error ? err.message : 'Please try again.',
                                  }),
                                );
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Layers className="h-3.5 w-3.5" />
                            <span>Bundle Lot</span>
                          </button>
                          {FEATURES.buylistEnabled && (
                            <button
                              type="button"
                              onClick={() => {
                                void onAgingStockAction(entry.item, 'move_trade_in')
                                  .then(() =>
                                    pushToast({
                                      tone: 'info',
                                      title: 'Moved to Trade-In Stack',
                                      description: `${entry.item.title} reserved for buylist / trade-in.`,
                                    }),
                                  )
                                  .catch((err) =>
                                    pushToast({
                                      tone: 'error',
                                      title: 'Failed to move to Trade-In Stack',
                                      description: err instanceof Error ? err.message : 'Please try again.',
                                    }),
                                  );
                              }}
                              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              Move to Trade-In
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            )}

            {cleanupContent}
          </div>
        )}

        {actionCenterTab === 'pricing' && (() => {
          const pendingAutoChanges = (workspace.pendingPriceChanges ?? []).filter(
            (p) => p.status === 'pending',
          );
          const totalPendingPricing = pendingAutoChanges.length + pendingProposals.length;
          const allSelected =
            pendingAutoChanges.length > 0 &&
            pendingAutoChanges.every((p) => selectedPendingIds.has(p.id));
          const selectedList = pendingAutoChanges
            .filter((p) => selectedPendingIds.has(p.id))
            .map((p) => p.id);

          const handleApproveIds = async (ids: string[]) => {
            if (!onApprovePendingPriceChanges || ids.length === 0 || pendingBusy) return;
            setPendingBusy(true);
            try {
              const undoRecords = await onApprovePendingPriceChanges(ids);
              setSelectedPendingIds((prev) => {
                const next = new Set(prev);
                for (const id of ids) next.delete(id);
                return next;
              });
              pushToast({
                tone: 'success',
                title: `Approved ${ids.length} price ${ids.length === 1 ? 'change' : 'changes'}`,
                description: 'Inventory list prices and price change log updated.',
                action:
                  undoRecords.length > 0 && onUndoApprovedPriceChanges
                    ? {
                        label: 'Undo',
                        onClick: () => {
                          void onUndoApprovedPriceChanges(undoRecords).catch((err) =>
                            pushToast({
                              tone: 'error',
                              title: 'Failed to undo price changes',
                              description: err instanceof Error ? err.message : 'Please try again.',
                            }),
                          );
                        },
                      }
                    : undefined,
              });
            } catch (err) {
              pushToast({
                tone: 'error',
                title: 'Failed to approve price changes',
                description: err instanceof Error ? err.message : 'Please try again.',
              });
            } finally {
              setPendingBusy(false);
            }
          };

          const handleRejectIds = async (ids: string[]) => {
            if (!onRejectPendingPriceChanges || ids.length === 0 || pendingBusy) return;
            setPendingBusy(true);
            try {
              await onRejectPendingPriceChanges(ids);
              setSelectedPendingIds((prev) => {
                const next = new Set(prev);
                for (const id of ids) next.delete(id);
                return next;
              });
              pushToast({
                tone: 'info',
                title: `Rejected ${ids.length} price ${ids.length === 1 ? 'change' : 'changes'}`,
                description: 'List prices left unchanged.',
              });
            } catch (err) {
              pushToast({
                tone: 'error',
                title: 'Failed to reject price changes',
                description: err instanceof Error ? err.message : 'Please try again.',
              });
            } finally {
              setPendingBusy(false);
            }
          };

          return (
            <div
              id="ac-panel-pricing"
              role="tabpanel"
              aria-labelledby="ac-tab-pricing"
              className="animate-page-enter rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Pending Price Changes ({totalPendingPricing})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Automatic rule proposals waiting for your approval before updating live prices.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedList.length > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={pendingBusy}
                        onClick={() => void handleApproveIds(selectedList)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>Approve Selected ({selectedList.length})</span>
                      </button>
                      <button
                        type="button"
                        disabled={pendingBusy}
                        onClick={() => void handleRejectIds(selectedList)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Reject Selected ({selectedList.length})</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigate('price_rules')}
                    className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap"
                  >
                    <span>Open Price Rules</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {totalPendingPricing === 0 ? (
                <div className="px-6 py-12 text-center space-y-2">
                  <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                    <Check className="h-5 w-5" />
                  </span>
                  <div className="text-sm font-semibold text-slate-900">
                    All caught up — nothing needs your attention here.
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    When a Price Rule suggests an update, it will appear here for one-click approval.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {pendingAutoChanges.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                          <tr>
                            <th className="w-10 px-4 py-2.5">
                              <input
                                type="checkbox"
                                aria-label="Select all pending price changes"
                                checked={allSelected}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedPendingIds(
                                      new Set(pendingAutoChanges.map((p) => p.id)),
                                    );
                                  } else {
                                    setSelectedPendingIds(new Set());
                                  }
                                }}
                                className="rounded border-slate-300"
                              />
                            </th>
                            <th className="px-4 py-2.5 whitespace-nowrap">Card</th>
                            <th className="px-4 py-2.5 text-right whitespace-nowrap">Old Price</th>
                            <th className="px-4 py-2.5 text-right whitespace-nowrap">Market</th>
                            <th className="px-4 py-2.5 text-right whitespace-nowrap">Proposed Price</th>
                            <th className="px-4 py-2.5">Rule / Reason</th>
                            <th className="px-4 py-2.5 text-right whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {pendingAutoChanges.map((change, idx) => {
                            const inv = workspace.inventoryItems.find(
                              (i) => i.id === change.inventory_item_id,
                            );
                            const rule = (workspace.priceRules ?? []).find(
                              (r) => r.id === change.rule_id,
                            );
                            const deltaPct =
                              change.old_price > 0
                                ? ((change.proposed_price - change.old_price) / change.old_price) *
                                  100
                                : 0;
                            const isChecked = selectedPendingIds.has(change.id);

                            return (
                              <tr
                                key={change.id}
                                className={isChecked ? 'bg-emerald-50/40' : 'hover:bg-slate-50/70'}
                              >
                                <td className="px-4 py-2.5">
                                  <input
                                    type="checkbox"
                                    aria-label={`Select ${inv?.title ?? change.inventory_item_id}`}
                                    checked={isChecked}
                                    onClick={(e) => {
                                      const shift = (e.nativeEvent as MouseEvent).shiftKey;
                                      const targetChecked = (e.target as HTMLInputElement).checked;
                                      setSelectedPendingIds((prev) => {
                                        const next = new Set(prev);
                                        if (shift && lastPendingIdxRef.current !== null) {
                                          const start = Math.min(lastPendingIdxRef.current, idx);
                                          const end = Math.max(lastPendingIdxRef.current, idx);
                                          for (let i = start; i <= end; i++) {
                                            const id = pendingAutoChanges[i]?.id;
                                            if (id) {
                                              if (targetChecked) next.add(id);
                                              else next.delete(id);
                                            }
                                          }
                                        } else {
                                          if (targetChecked) next.add(change.id);
                                          else next.delete(change.id);
                                        }
                                        return next;
                                      });
                                      lastPendingIdxRef.current = idx;
                                    }}
                                    onChange={() => {}}
                                    className="rounded border-slate-300"
                                  />
                                </td>
                                <td className="px-4 py-2.5">
                                  <div className="font-semibold text-slate-900">
                                    {inv?.title ?? 'Inventory Card'}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {[inv?.set_name, inv?.card_number, inv?.condition]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </div>
                                </td>
                                <td className="px-4 py-2.5 text-right tabular-nums text-slate-500 line-through">
                                  {formatMoney(change.old_price, currency)}
                                </td>
                                <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">
                                  {change.market_price_at_eval
                                    ? formatMoney(change.market_price_at_eval, currency)
                                    : '—'}
                                </td>
                                <td className="px-4 py-2.5 text-right tabular-nums">
                                  <span className="font-semibold text-slate-900">
                                    {formatMoney(change.proposed_price, currency)}
                                  </span>
                                  <span
                                    className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                      deltaPct < 0
                                        ? 'bg-amber-50 text-amber-800'
                                        : 'bg-emerald-50 text-emerald-700'
                                    }`}
                                  >
                                    {deltaPct >= 0 ? '+' : ''}
                                    {deltaPct.toFixed(1)}%
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 max-w-xs">
                                  {rule && (
                                    <div className="font-semibold text-slate-800">{rule.name}</div>
                                  )}
                                  <div className="text-[11px] text-slate-500 line-clamp-2">
                                    {change.reason}
                                  </div>
                                </td>
                                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={pendingBusy}
                                      onClick={() => void handleApproveIds([change.id])}
                                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                    >
                                      <Check className="h-3 w-3" />
                                      <span>Approve</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={pendingBusy}
                                      onClick={() => void handleRejectIds([change.id])}
                                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                    >
                                      <X className="h-3 w-3" />
                                      <span>Reject</span>
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {pendingProposals.length > 0 && (
                    <div className="divide-y divide-slate-100 border-t border-slate-100">
                      {pendingProposals.map((prop) => {
                        const inv = workspace.inventoryItems.find(
                          (i) => i.id === prop.inventory_item_id,
                        );
                        return (
                          <div
                            key={prop.id}
                            className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
                          >
                            <div>
                              <div className="text-sm font-medium text-slate-900">
                                {inv?.title ?? 'Listing'} · {prop.platform.toUpperCase()}
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5">{prop.reason}</div>
                            </div>
                            <div className="flex items-center gap-4">
                              <div className="text-right tabular-nums text-xs">
                                <div className="text-slate-500 line-through">
                                  {formatMoney(prop.current_price, currency)}
                                </div>
                                <div className="text-sm font-semibold text-slate-900">
                                  {formatMoney(prop.proposed_price, currency)}
                                </div>
                                <div className="text-emerald-700">
                                  Take-home {formatMoney(prop.estimated_earnings, currency)}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    void onApproveProposal(prop.id)
                                      .then(() =>
                                        pushToast({
                                          tone: 'success',
                                          title: 'Price update approved',
                                          description: `Updated listing to ${formatMoney(prop.proposed_price, currency)}.`,
                                        }),
                                      )
                                      .catch((err) =>
                                        pushToast({
                                          tone: 'error',
                                          title: 'Failed to approve price update',
                                          description: err instanceof Error ? err.message : 'Please try again.',
                                        }),
                                      );
                                  }}
                                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  <span>Approve</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void onRejectProposal(prop.id)
                                      .then(() =>
                                        pushToast({
                                          tone: 'info',
                                          title: 'Suggestion dismissed',
                                          description: 'Listing price left unchanged.',
                                        }),
                                      )
                                      .catch((err) =>
                                        pushToast({
                                          tone: 'error',
                                          title: 'Failed to dismiss suggestion',
                                          description: err instanceof Error ? err.message : 'Please try again.',
                                        }),
                                      );
                                  }}
                                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                >
                                  <X className="h-3.5 w-3.5" />
                                  <span>Dismiss</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </div>
    );
  }

  return <AnalyticsView workspace={workspace} onNavigate={onNavigate} />;
}

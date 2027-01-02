import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ClipboardList,
  Download,
  Image as ImageIcon,
  Link2,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  ShoppingBag,
  Store,
  Upload,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {handleToastAwareTab} from '@/src/components/ui/toastFocus';
import {ImportShippingCsvModal} from '@/src/components/orders/ImportShippingCsvModal';
import {PullSheetPrintModal} from '@/src/components/orders/PullSheetPrintModal';
import {
  RecordOrderModal,
  type RecordOrderSubmitPayload,
} from '@/src/components/orders/RecordOrderModal';
import {Button} from '@/src/components/ui/Button';
import {PageHeaderCard} from '@/src/components/ui/PageHeaderCard';
import {
  FinishBadge,
  MarketplaceChannelBadge,
  resolveInventoryThumbnailUrl,
} from '@/src/components/ui/CardTableCells';
import {CompactCardThumb} from '@/src/components/ui/CompactInventoryCard';
import {DataTable, type DataTableColumn, type DataTableFilterDef} from '@/src/components/ui/DataTable';
import {InlineSavedCheck, useToast} from '@/src/components/ui/ToastProvider';
import {formatMerchantError} from '@/src/lib/errors/merchantError';
import {computeOrderAccounting} from '@/src/lib/analytics/metrics';
import {formatMoneyOrDash, getOrgCurrencyContext} from '@/src/lib/currency';
import {downloadCsvFile} from '@/src/lib/marketplaces/csvExport';
import {
  buildTcgplayerOrderImportDiff,
  exportTcgplayerTrackingCsv,
  parseTcgplayerOrderCsv,
  type TcgplayerOrderCsvParseResult,
  type TcgplayerUnmatchedLineItem,
} from '@/src/lib/marketplaces/tcgplayerCsvSync';
import {
  buildPickListRows,
  exportPickListCsv,
  type PickListSortMode,
} from '@/src/lib/orders/pickList';
import {
  confirmOrdersShipped,
  flagOrdersNeedsAttention,
  getTrackingExportBatches,
  isOrderNeedsUploadOrOpen,
  revertOrdersToTrackingExported,
  sortOrdersOldestFirst,
  transitionOrdersOnTrackingExport,
} from '@/src/lib/orders/trackingConfirmation';
import {getLanguageShortBadge, normalizeLanguage} from '@/src/lib/scanning/language';
import type {InventoryItem, Order, OrderItem, OrderPlatform, TenantWorkspace} from '@/src/types/domain';

interface OrdersPickListViewProps {
  workspace: TenantWorkspace;
  initialStatusFilter?: string;
  onStatusFilterConsumed?: () => void;
  onSimulateOrder: (params: RecordOrderSubmitPayload) => Promise<void>;
  onUpdateOrderStatus: (order: Order, nextStatus: Order['status']) => Promise<void>;
  onBulkUpdateOrders?: (orders: Order[]) => Promise<void>;
  onUpdateOrderTracking?: (order: Order, trackingNumber: string, carrier: string) => Promise<void>;
  onUpdateOrderShippingCost?: (order: Order, shippingCost: number) => Promise<void>;
  onImportTcgplayerOrders?: (payload: {
    newOrders: Order[];
    newOrderItems: OrderItem[];
    updatedInventoryItems: InventoryItem[];
  }) => Promise<void>;
  onLinkTcgplayerSku?: (params: {
    inventoryItemId: string;
    tcgplayerId: string;
    orderNumber?: string;
  }) => Promise<void>;
  onReassignItemLocation?: (
    inventoryItemId: string,
    nextLocationId: string,
  ) => Promise<void>;
  onOpenMarketplaces?: () => void;
}

const CHANNEL_LABELS: Record<OrderPlatform, string> = {
  ebay: 'eBay',
  shopify: 'Shopify',
  wix: 'Wix',
  square: 'Square',
  mana_pool: 'Mana Pool',
  woocommerce: 'WooCommerce',
  tcgplayer: 'TCGplayer',
  cardmarket: 'Cardmarket',
  manual: 'In-Store POS',
};

const ORDER_STATUS_LABELS: Record<Order['status'], string> = {
  pending: 'Pending',
  paid: 'Paid',
  imported: 'Imported',
  picked: 'Picked',
  packed: 'Packed',
  tracking_exported: 'Tracking Exported',
  confirmed_shipped: 'Confirmed Shipped',
  shipped: 'Shipped',
  needs_attention: 'Needs Attention',
  canceled: 'Canceled',
  refunded: 'Refunded',
};

const ORDER_STATUS_PILLS: Record<Order['status'], string> = {
  paid: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  imported: 'bg-slate-100 text-slate-700 border-slate-200',
  picked: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  packed: 'bg-blue-50 text-blue-700 border-blue-200',
  tracking_exported: 'bg-amber-50 text-amber-800 border-amber-300',
  confirmed_shipped: 'bg-emerald-50 text-emerald-700 border-emerald-300',
  shipped: 'bg-slate-100 text-slate-700 border-slate-200',
  needs_attention: 'bg-red-50 text-red-700 border-red-200',
  canceled: 'bg-red-50 text-red-700 border-red-200',
  refunded: 'bg-red-50 text-red-700 border-red-200',
};

function useDialogA11y(open: boolean, onClose: () => void) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const dialog = dialogRef.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusables = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    const timer = window.setTimeout(() => {
      (focusables()[0] ?? dialog)?.focus({preventScroll: true});
    }, 0);
    const onKeyDown = (e: KeyboardEvent) => {
      const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'));
      if (dialogs[dialogs.length - 1] !== dialog) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
        return;
      }
      handleToastAwareTab(e, dialog, focusables);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      if (!document.querySelector('[role="dialog"][aria-modal="true"]')) {
        document.body.style.overflow = prevOverflow;
      }
      if (trigger?.isConnected) trigger.focus({preventScroll: true});
    };
  }, [open]);
  return dialogRef;
}

export function OrdersPickListView({
  workspace,
  initialStatusFilter,
  onStatusFilterConsumed,
  onSimulateOrder,
  onUpdateOrderStatus,
  onBulkUpdateOrders,
  onUpdateOrderTracking,
  onUpdateOrderShippingCost,
  onImportTcgplayerOrders,
  onLinkTcgplayerSku,
  onReassignItemLocation,
  onOpenMarketplaces,
}: OrdersPickListViewProps) {
  const {showToast, pushToast} = useToast();
  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );

  const [subTab, setSubTab] = useState<'orders' | 'pick_list'>('orders');
  const [recordOrderOpen, setRecordOrderOpen] = useState(false);
  const [importCsvModalOpen, setImportCsvModalOpen] = useState(false);
  const [savedOrderId, setSavedOrderId] = useState<string | null>(null);
  const [quickStatusPreset, setQuickStatusPreset] = useState<string>(initialStatusFilter ?? 'all');

  // TCGplayer CSV Round-Trip state
  const [tcgCsvText, setTcgCsvText] = useState('');
  const [tcgImporting, setTcgImporting] = useState(false);
  const [unmatchedSkus, setUnmatchedSkus] = useState<TcgplayerUnmatchedLineItem[]>([]);
  const [skuLinkSelections, setSkuLinkSelections] = useState<Record<string, string>>({});
  const [linkingRowKey, setLinkingRowKey] = useState<string | null>(null);
  const [trackingWarningConfirm, setTrackingWarningConfirm] = useState<{
    csvText: string;
    filename: string;
    exportedCount: number;
    batchId: string;
    orderIds: string[];
    warnings: Array<{orderNumber: string; valueOfProducts: number}>;
  } | null>(null);
  const [selectedOrderIds, setSelectedOrderIds] = useState<Record<string, boolean>>({});
  const [confirmUploadModal, setConfirmUploadModal] = useState<{
    orderIds: string[];
    batchLabel: string;
  } | null>(null);
  const [uploadConfirmedChecked, setUploadConfirmedChecked] = useState(false);
  const [showFailedUploadPanel, setShowFailedUploadPanel] = useState(false);
  const [failedUploadNote, setFailedUploadNote] = useState('');
  const [confirmBusy, setConfirmBusy] = useState(false);
  const confirmDialogRef = useDialogA11y(
    Boolean(confirmUploadModal),
    () => {
      if (!confirmBusy) setConfirmUploadModal(null);
    },
  );

  useEffect(() => {
    if (initialStatusFilter) {
      setQuickStatusPreset(initialStatusFilter);
      setSubTab('orders');
      onStatusFilterConsumed?.();
    }
  }, [initialStatusFilter, onStatusFilterConsumed]);

  // Pick List Generator controls (defaulting to Paid + Pending across all channels)
  const [sortMode, setSortMode] = useState<PickListSortMode>('by_location');
  const [verifyPullInput, setVerifyPullInput] = useState('');
  const [editingBinRowId, setEditingBinRowId] = useState<string | null>(null);
  const [channelFilter, setChannelFilter] = useState<'all' | OrderPlatform>('all');
  const [includePaid, setIncludePaid] = useState(true);
  const [includePending, setIncludePending] = useState(true);
  const [includePacked, setIncludePacked] = useState(false);
  const [pulledRowIds, setPulledRowIds] = useState<Record<string, boolean>>({});
  const [printModalOpen, setPrintModalOpen] = useState(false);

  const pickListRows = useMemo(() => {
    const statuses: Order['status'][] = [];
    if (includePaid) {
      statuses.push('paid');
    }
    if (includePending) {
      statuses.push('pending');
    }
    if (includePacked) {
      statuses.push('packed');
    }
    return buildPickListRows({
      orders: workspace.orders,
      orderItems: workspace.orderItems,
      inventoryItems: workspace.inventoryItems,
      inventoryLotItems: workspace.inventoryLotItems,
      storageLocations: workspace.storageLocations,
      includeStatuses: statuses,
      platformFilter: channelFilter,
      sortMode,
    });
  }, [
    workspace.orders,
    workspace.orderItems,
    workspace.inventoryItems,
    workspace.inventoryLotItems,
    workspace.storageLocations,
    includePaid,
    includePending,
    includePacked,
    channelFilter,
    sortMode,
  ]);

  const displayedOrders = useMemo(() => {
    if (quickStatusPreset === 'open') {
      return sortOrdersOldestFirst(workspace.orders.filter(isOrderNeedsUploadOrOpen));
    }
    if (quickStatusPreset === 'pending_upload') {
      return sortOrdersOldestFirst(
        workspace.orders.filter((o) => o.status === 'tracking_exported'),
      );
    }
    if (quickStatusPreset === 'needs_attention') {
      return sortOrdersOldestFirst(
        workspace.orders.filter((o) => o.status === 'needs_attention'),
      );
    }
    return workspace.orders;
  }, [workspace.orders, quickStatusPreset]);

  const trackingExportedOrders = useMemo(
    () => workspace.orders.filter((o) => o.status === 'tracking_exported'),
    [workspace.orders],
  );
  const trackingBatches = useMemo(
    () => getTrackingExportBatches(workspace.orders),
    [workspace.orders],
  );

  const fulfillmentKpis = useMemo(() => {
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const toPullStatuses = new Set<Order['status']>([
      'pending',
      'paid',
      'imported',
      'picked',
      'needs_attention',
    ]);
    const toShipStatuses = new Set<Order['status']>(['packed', 'tracking_exported']);
    const completedStatuses = new Set<Order['status']>(['confirmed_shipped', 'shipped']);
    let toPull = 0;
    let toShip = 0;
    let completed30 = 0;
    let revenue30 = 0;
    for (const order of workspace.orders) {
      if (toPullStatuses.has(order.status)) toPull += 1;
      if (toShipStatuses.has(order.status)) toShip += 1;
      const completedAt = new Date(order.confirmed_shipped_at ?? order.ordered_at).getTime();
      if (completedStatuses.has(order.status) && completedAt >= thirtyDaysAgo) {
        completed30 += 1;
      }
      if (order.status !== 'canceled' && order.status !== 'refunded') {
        const orderedAt = new Date(order.ordered_at).getTime();
        if (orderedAt >= thirtyDaysAgo) {
          const fx = order.fx_rate_snapshot && order.fx_rate_snapshot > 0 ? order.fx_rate_snapshot : 1;
          revenue30 += order.total_amount * fx;
        }
      }
    }
    return {toPull, toShip, completed30, revenue30};
  }, [workspace.orders]);

  const tcgParsePreview: TcgplayerOrderCsvParseResult | null = useMemo(() => {
    if (!tcgCsvText.trim()) return null;
    return parseTcgplayerOrderCsv(tcgCsvText, workspace.inventoryItems, workspace.orders);
  }, [tcgCsvText, workspace.inventoryItems, workspace.orders]);

  const handleCommitTcgImport = async (): Promise<boolean> => {
    if (!tcgParsePreview || !onImportTcgplayerOrders) return false;
    setTcgImporting(true);
    try {
      const tcgFee = workspace.platformFeeConfigs.find((f) => f.platform === 'tcgplayer');
      const diff = buildTcgplayerOrderImportDiff({
        orgId: workspace.organization.id,
        parsed: tcgParsePreview,
        inventoryItems: workspace.inventoryItems,
        existingOrders: workspace.orders,
        feePercent: tcgFee?.percent_fee,
        feeFixed: tcgFee?.fixed_fee,
      });

      if (diff.newOrders.length === 0) {
        showToast(
          `0 new orders added — ${diff.skippedDuplicates} duplicate order(s) skipped.`,
          'info',
        );
        setTcgCsvText('');
        return true;
      }

      await onImportTcgplayerOrders({
        newOrders: diff.newOrders,
        newOrderItems: diff.newOrderItems,
        updatedInventoryItems: diff.updatedInventoryItems,
      });

      if (tcgParsePreview.unmatchedItems.length > 0) {
        setUnmatchedSkus((prev) => {
          const seen = new Set(prev.map((u) => u.rowKey));
          const merged = [...prev];
          for (const item of tcgParsePreview.unmatchedItems) {
            if (!seen.has(item.rowKey)) {
              merged.push(item);
            }
          }
          return merged;
        });
      }

      showToast(
        `Imported ${diff.newOrders.length} TCGplayer order(s)${diff.skippedDuplicates > 0 ? ` (${diff.skippedDuplicates} duplicate skipped)` : ''}.`,
        'success',
      );
      setTcgCsvText('');
      return true;
    } catch (err) {
      const formatted = formatMerchantError(
        err,
        'Could not import TCGplayer orders. Please try again.',
      );
      pushToast({
        title: 'Order import failed',
        description: formatted.summary,
        details: formatted.details,
        tone: 'error',
      });
      return false;
    } finally {
      setTcgImporting(false);
    }
  };

  const persistUpdatedOrders = async (updatedOrders: Order[]) => {
    if (updatedOrders.length === 0) return;
    if (onBulkUpdateOrders) {
      await onBulkUpdateOrders(updatedOrders);
      return;
    }
    for (const order of updatedOrders) {
      await onUpdateOrderStatus(order, order.status);
    }
  };

  const finalizeTrackingExport = async (
    filename: string,
    csvText: string,
    batchId: string,
    orderIds: string[],
  ) => {
    downloadCsvFile(filename, csvText);
    const transitioned = transitionOrdersOnTrackingExport(workspace.orders, orderIds, batchId);
    const idSet = new Set(orderIds);
    const changed = transitioned.filter((o) => idSet.has(o.id));
    await persistUpdatedOrders(changed);
    showToast(
      `Exported tracking CSV (${batchId}) for ${changed.length} order(s) — confirm once uploaded to TCGplayer.`,
      'success',
    );
  };

  const handleExportTrackingCsv = (overrideOrders?: Order[]) => {
    const basePool = overrideOrders ?? displayedOrders;
    const tcgOrders = overrideOrders
      ? overrideOrders
      : basePool.filter(
          (o) =>
            o.platform === 'tcgplayer' ||
            o.status === 'shipped' ||
            o.status === 'packed' ||
            o.status === 'picked' ||
            o.status === 'imported' ||
            o.status === 'needs_attention',
        );
    const targetOrders = tcgOrders.length > 0 ? tcgOrders : basePool;
    if (targetOrders.length === 0) {
      showToast('No orders available to export tracking.', 'info');
      return;
    }
    const res = exportTcgplayerTrackingCsv(targetOrders);
    const exportedIds = targetOrders.map((o) => o.id);
    if (res.untrackedOver50Warnings.length > 0) {
      setTrackingWarningConfirm({
        csvText: res.csvText,
        filename: res.filename,
        exportedCount: res.exportedCount,
        batchId: res.trackingExportBatchId,
        orderIds: exportedIds,
        warnings: res.untrackedOver50Warnings,
      });
      return;
    }
    void finalizeTrackingExport(res.filename, res.csvText, res.trackingExportBatchId, exportedIds);
  };

  const openConfirmUploadModal = (orderIds: string[], batchLabel: string) => {
    if (orderIds.length === 0) return;
    setUploadConfirmedChecked(false);
    setShowFailedUploadPanel(false);
    setFailedUploadNote('');
    setConfirmUploadModal({orderIds, batchLabel});
  };

  const handleConfirmShipped = async () => {
    if (!confirmUploadModal || !uploadConfirmedChecked) return;
    setConfirmBusy(true);
    try {
      const targetIds = confirmUploadModal.orderIds;
      const updated = confirmOrdersShipped(workspace.orders, targetIds);
      const idSet = new Set(targetIds);
      await persistUpdatedOrders(updated.filter((o) => idSet.has(o.id)));
      setSelectedOrderIds((prev) => {
        const next = {...prev};
        for (const id of targetIds) delete next[id];
        return next;
      });
      setConfirmUploadModal(null);
      showToast(
        `Confirmed ${targetIds.length} order(s) as Shipped.`,
        'success',
        undefined,
        {
          label: 'Move back to Tracking Exported',
          onClick: () => {
            void handleRevertToTrackingExported(targetIds);
          },
        },
      );
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleFlagFailedRows = async () => {
    if (!confirmUploadModal) return;
    setConfirmBusy(true);
    try {
      const targetIds = confirmUploadModal.orderIds;
      const updated = flagOrdersNeedsAttention(workspace.orders, targetIds, failedUploadNote);
      const idSet = new Set(targetIds);
      await persistUpdatedOrders(updated.filter((o) => idSet.has(o.id)));
      setConfirmUploadModal(null);
      setQuickStatusPreset('needs_attention');
      showToast(
        `Flagged ${targetIds.length} order(s) as Needs Attention.`,
        'warning',
      );
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleRevertToTrackingExported = async (targetIds: string[]) => {
    const updated = revertOrdersToTrackingExported(workspace.orders, targetIds);
    const idSet = new Set(targetIds);
    await persistUpdatedOrders(updated.filter((o) => idSet.has(o.id)));
    showToast(`Moved ${targetIds.length} order(s) back to Tracking Exported.`, 'info');
  };

  const handleLinkUnmatchedSku = async (item: TcgplayerUnmatchedLineItem) => {
    const selectedInvId = skuLinkSelections[item.rowKey];
    if (!selectedInvId || !onLinkTcgplayerSku) return;
    setLinkingRowKey(item.rowKey);
    try {
      await onLinkTcgplayerSku({
        inventoryItemId: selectedInvId,
        tcgplayerId: item.tcgplayerId || item.sku,
        orderNumber: item.orderNumber,
      });
      setUnmatchedSkus((prev) => prev.filter((u) => u.rowKey !== item.rowKey));
      showToast(`Linked ${item.productName} and saved TCGplayer ID for future imports.`, 'success');
    } finally {
      setLinkingRowKey(null);
    }
  };

  const handleRecordOrderSubmit = async (payload: RecordOrderSubmitPayload) => {
    try {
      await onSimulateOrder(payload);
      showToast(
        'Order recorded — stock deducted and connected channels queued to update.',
        'success',
      );
    } catch (err) {
      const formatted = formatMerchantError(err, 'Could not record this order. Please try again.');
      pushToast({
        title: 'Could not record order',
        description: formatted.summary,
        details: formatted.details,
        tone: 'error',
      });
      throw err;
    }
  };

  const handleStatusChange = async (order: Order, nextStatus: Order['status']) => {
    await onUpdateOrderStatus(order, nextStatus);
    setSavedOrderId(order.id);
    window.setTimeout(() => {
      setSavedOrderId((prev) => (prev === order.id ? null : prev));
    }, 1800);
    showToast(
      `Order #${order.external_order_id} marked ${ORDER_STATUS_LABELS[nextStatus]}.`,
      'success',
    );
  };

  const handleDownloadCsv = () => {
    const csv = exportPickListCsv(pickListRows);
    const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `deckledger-pick-list-${sortMode}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`Exported ${pickListRows.length} pick list line(s) to CSV.`, 'success');
  };

  const renderMobileOrderCard = (o: Order) => {
    const fx = o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1;
    const total = o.total_amount * fx;
    const orderItemsForOrder = workspace.orderItems.filter((li) => li.order_id === o.id);
    const cardCount = orderItemsForOrder.reduce((sum, li) => sum + li.quantity, 0);
    const cogs = orderItemsForOrder.reduce((sum, li) => {
      const inv = li.inventory_item_id
        ? workspace.inventoryItems.find((i) => i.id === li.inventory_item_id)
        : undefined;
      return sum + (inv?.cost_basis ?? 0) * li.quantity;
    }, 0);
    const net = computeOrderAccounting(o, cogs).netProfit;
    const orderValue = o.value_of_products ?? o.subtotal;
    const needsSignature = orderValue > 250;
    const needsTracking = orderValue > 49.99;

    return (
      <div className="flex items-start gap-3 p-3.5">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tabular-nums text-slate-900">
                #{o.external_order_id}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <MarketplaceChannelBadge platform={o.platform} />
                <span
                  className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${
                    ORDER_STATUS_PILLS[o.status]
                  }`}
                >
                  {ORDER_STATUS_LABELS[o.status]}
                </span>
                {needsSignature ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
                    <AlertTriangle className="h-3 w-3" />
                    Signature
                  </span>
                ) : needsTracking ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                    <AlertTriangle className="h-3 w-3" />
                    Tracking
                  </span>
                ) : null}
              </div>
            </div>
            <div className="shrink-0 text-right tabular-nums">
              <div className="text-sm font-semibold text-slate-900">
                {formatMoneyOrDash(total, currencyCtx.baseCurrency)}
              </div>
              <div
                className={`text-[11px] font-medium ${
                  net >= 0 ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                Net {formatMoneyOrDash(net, currencyCtx.baseCurrency)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
            <span className="max-w-full truncate text-slate-700">{o.buyer_name}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {cardCount} {cardCount === 1 ? 'card' : 'cards'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{new Date(o.ordered_at).toLocaleDateString()}</span>
            {o.tracking_export_batch_id && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-slate-500 tabular-nums">
                  Batch {o.tracking_export_batch_id}
                </span>
              </>
            )}
          </div>

          {o.status === 'needs_attention' && o.fulfillment_note && (
            <div className="text-[11px] text-red-700">{o.fulfillment_note}</div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
            <InlineSavedCheck visible={savedOrderId === o.id} />
            <select
              value={o.status}
              onChange={(e) => void handleStatusChange(o, e.target.value as Order['status'])}
              aria-label={`Status for order ${o.external_order_id}`}
              className="min-h-[44px] sm:min-h-[40px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-base sm:text-xs font-semibold text-slate-700 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
            >
              {Object.entries(ORDER_STATUS_LABELS).map(([status, label]) => (
                <option key={status} value={status}>
                  {label}
                </option>
              ))}
            </select>
            {o.status === 'tracking_exported' && (
              <Button
                type="button"
                variant="soft"
                size="compact"
                onClick={() =>
                  openConfirmUploadModal(
                    [o.id],
                    o.tracking_export_batch_id || `#${o.external_order_id}`,
                  )
                }
                icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                className="px-2.5 text-[11px]"
              >
                Mark Uploaded
              </Button>
            )}
            {o.status === 'confirmed_shipped' && (
              <Button
                type="button"
                variant="secondary"
                size="compact"
                onClick={() => void handleRevertToTrackingExported([o.id])}
                icon={<RotateCcw className="h-3.5 w-3.5" />}
                className="px-2.5 text-[11px]"
              >
                Move Back
              </Button>
            )}
            {o.status === 'needs_attention' && (
              <Button
                type="button"
                variant="secondary"
                size="compact"
                onClick={() => handleExportTrackingCsv([o])}
                icon={<Download className="h-3.5 w-3.5" />}
                className="border-amber-300 bg-amber-50 px-2.5 text-[11px] text-amber-900 hover:bg-amber-100"
              >
                Re-export CSV
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const orderColumns: DataTableColumn<Order>[] = [
    {
      id: 'order_id',
      header: 'Order #',
      accessor: (o) => o.external_order_id,
      sortable: true,
      render: (o) => {
        const val = o.value_of_products ?? o.subtotal;
        const needsSignature = val > 250;
        const needsTracking = val > 49.99;
        return (
          <div className="flex flex-col gap-1">
            <span className="tabular-nums text-xs font-semibold text-slate-900 whitespace-nowrap">
              #{o.external_order_id}
            </span>
            {needsSignature ? (
              <span className="inline-flex w-fit items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700 whitespace-nowrap">
                <AlertTriangle className="h-2.5 w-2.5" />
                Signature required (&gt;$250)
              </span>
            ) : needsTracking ? (
              <span className="inline-flex w-fit items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 whitespace-nowrap">
                <AlertTriangle className="h-2.5 w-2.5" />
                Tracking required (&gt;$49.99)
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      id: 'platform',
      header: 'Channel',
      accessor: (o) => CHANNEL_LABELS[o.platform],
      sortable: true,
      render: (o) => <MarketplaceChannelBadge platform={o.platform} />,
    },
    {
      id: 'buyer',
      header: 'Buyer',
      accessor: (o) => o.buyer_name,
      sortable: true,
      className: 'max-w-[200px]',
      render: (o) => (
        <span
          className="block max-w-[200px] truncate text-sm text-slate-800"
          title={o.buyer_name}
        >
          {o.buyer_name}
        </span>
      ),
    },
    {
      id: 'items',
      header: 'Cards',
      accessor: (o) =>
        workspace.orderItems
          .filter((oi) => oi.order_id === o.id)
          .reduce((sum, oi) => sum + oi.quantity, 0),
      sortable: true,
      align: 'right',
      render: (o) => {
        const count = workspace.orderItems
          .filter((oi) => oi.order_id === o.id)
          .reduce((sum, oi) => sum + oi.quantity, 0);
        return (
          <span className="tabular-nums text-xs font-medium text-slate-700 whitespace-nowrap">
            {count}
          </span>
        );
      },
    },
    {
      id: 'status',
      header: 'Fulfillment Status',
      accessor: (o) => o.status,
      sortable: true,
      render: (o) => (
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5">
            <div className="group/status relative inline-flex items-center">
              <select
                value={o.status}
                onChange={(e) => void handleStatusChange(o, e.target.value as Order['status'])}
                aria-label={`Status for order ${o.external_order_id}`}
                className="appearance-none rounded-lg border border-transparent bg-transparent py-1 pl-2 pr-6 text-xs font-semibold text-slate-800 hover:border-slate-200 hover:bg-white focus:border-emerald-600 focus:bg-white focus:outline-none motion-safe:transition-colors cursor-pointer"
              >
                <option value="imported">Imported</option>
                <option value="picked">Picked</option>
                <option value="packed">Packed</option>
                <option value="tracking_exported">Tracking Exported</option>
                <option value="confirmed_shipped">Confirmed Shipped</option>
                <option value="needs_attention">Needs Attention</option>
                <option value="pending">Pending</option>
                <option value="paid">Paid</option>
                <option value="shipped">Shipped</option>
                <option value="canceled">Canceled</option>
                <option value="refunded">Refunded</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-slate-400 opacity-0 group-hover/status:opacity-100 group-focus-within/status:opacity-100 motion-safe:transition-opacity" />
            </div>
            <InlineSavedCheck visible={savedOrderId === o.id} />
          </div>
          {o.tracking_export_batch_id && (
            <div className="text-[11px] font-medium text-slate-500 tabular-nums">
              Batch {o.tracking_export_batch_id}
            </div>
          )}
          {o.status === 'tracking_exported' && (
            <div>
              <button
                type="button"
                onClick={() =>
                  openConfirmUploadModal(
                    [o.id],
                    o.tracking_export_batch_id || `#${o.external_order_id}`,
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
              >
                <CheckCircle2 className="h-3 w-3" />
                <span>Mark Uploaded</span>
              </button>
            </div>
          )}
          {o.status === 'confirmed_shipped' && (
            <div>
              <button
                type="button"
                onClick={() => void handleRevertToTrackingExported([o.id])}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 underline"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Move back to Tracking Exported</span>
              </button>
            </div>
          )}
          {o.status === 'needs_attention' && (
            <div className="space-y-1">
              {o.fulfillment_note && (
                <div className="text-[11px] text-red-700 max-w-[200px]">
                  {o.fulfillment_note}
                </div>
              )}
              <button
                type="button"
                onClick={() => handleExportTrackingCsv([o])}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
              >
                <Download className="h-3 w-3" />
                <span>Re-export Tracking CSV</span>
              </button>
            </div>
          )}
        </div>
      ),
    },
    {
      id: 'tracking',
      header: 'Tracking',
      accessor: (o) => o.tracking_number ?? '',
      sortable: false,
      render: (o) => (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            defaultValue={o.tracking_number ?? ''}
            placeholder={o.carrier ? `Shipped (${o.carrier})` : 'Add tracking #'}
            aria-label={`Tracking number for order ${o.external_order_id}`}
            onBlur={(e) => {
              const nextVal = e.target.value.trim();
              if (nextVal !== (o.tracking_number ?? '') && onUpdateOrderTracking) {
                void onUpdateOrderTracking(o, nextVal, o.carrier ?? '');
              }
            }}
            className="w-32 rounded-lg border border-transparent bg-transparent px-2 py-1 text-xs tabular-nums text-slate-800 placeholder:text-slate-400 hover:border-slate-200 hover:bg-white focus:border-emerald-600 focus:bg-white focus:outline-none motion-safe:transition-colors"
          />
        </div>
      ),
    },
    {
      id: 'shipping_charged',
      header: 'Shipping Charged',
      accessor: (o) => {
        const fx = o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1;
        return (o.shipping_charged ?? o.shipping_amount) * fx;
      },
      sortable: true,
      align: 'right',
      render: (o) => {
        const fx = o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1;
        return (
          <span className="tabular-nums text-xs text-slate-600 whitespace-nowrap">
            {formatMoneyOrDash((o.shipping_charged ?? o.shipping_amount) * fx, currencyCtx.baseCurrency)}
          </span>
        );
      },
    },
    {
      id: 'shipping_cost',
      header: 'Shipping Cost',
      accessor: (o) => {
        const fx = o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1;
        return (o.shipping_cost ?? 0) * fx;
      },
      sortable: true,
      align: 'right',
      render: (o) => {
        const fx = o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1;
        const currentCost = (o.shipping_cost ?? 0) * fx;
        const isEstimate = o.shipping_cost_source === 'rule_estimate';
        const commitShipping = (raw: string) => {
          const parsed = Number.parseFloat(raw);
          if (!Number.isFinite(parsed) || parsed < 0) return;
          const rounded = Math.round(parsed * 100) / 100;
          if (Math.abs(rounded - currentCost) < 0.005 && o.shipping_cost_source === 'manual') {
            return;
          }
          if (onUpdateOrderShippingCost) {
            void onUpdateOrderShippingCost(o, rounded)
              .then(() => setSavedOrderId(o.id))
              .catch((err) =>
                showToast(
                  err instanceof Error ? err.message : 'Failed to update shipping cost.',
                  'error',
                ),
              );
          }
        };
        return (
          <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
            {isEstimate && (
              <span
                title="Estimated by default shipping rule — edit to set actual label cost"
                className="rounded-full border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600"
              >
                Est.
              </span>
            )}
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min={0}
              defaultValue={currentCost.toFixed(2)}
              key={`${o.id}-${currentCost}-${o.shipping_cost_source ?? ''}`}
              aria-label={`Shipping cost for order ${o.external_order_id}`}
              onBlur={(e) => commitShipping(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              className="w-24 min-w-[88px] rounded-lg border border-transparent bg-transparent px-1.5 py-1.5 text-right text-base tabular-nums text-slate-800 hover:border-slate-200 hover:bg-white focus:border-emerald-600 focus:bg-white focus:outline-none motion-safe:transition-colors sm:text-sm"
            />
          </div>
        );
      },
    },
    {
      id: 'fees',
      header: 'Fees',
      accessor: (o) => {
        const fx = o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1;
        return o.fee_amount * fx;
      },
      sortable: true,
      align: 'right',
      render: (o) => {
        const fx = o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1;
        return (
          <span className="tabular-nums text-xs text-slate-600 whitespace-nowrap">
            {formatMoneyOrDash(o.fee_amount * fx, currencyCtx.baseCurrency)}
          </span>
        );
      },
    },
    {
      id: 'total',
      header: 'Order Total',
      accessor: (o) => {
        const fx = o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1;
        return o.total_amount * fx;
      },
      sortable: true,
      align: 'right',
      render: (o) => {
        const fx = o.fx_rate_snapshot && o.fx_rate_snapshot > 0 ? o.fx_rate_snapshot : 1;
        return (
          <span className="tabular-nums text-sm font-semibold text-slate-900 whitespace-nowrap">
            {formatMoneyOrDash(o.total_amount * fx, currencyCtx.baseCurrency)}
          </span>
        );
      },
    },
    {
      id: 'net_profit',
      header: 'Net Profit',
      accessor: (o) => {
        const orderItemsForOrder = workspace.orderItems.filter((li) => li.order_id === o.id);
        const cogs = orderItemsForOrder.reduce((sum, li) => {
          const inv = li.inventory_item_id
            ? workspace.inventoryItems.find((i) => i.id === li.inventory_item_id)
            : undefined;
          return sum + (inv?.cost_basis ?? 0) * li.quantity;
        }, 0);
        return computeOrderAccounting(o, cogs).netProfit;
      },
      sortable: true,
      align: 'right',
      render: (o) => {
        const orderItemsForOrder = workspace.orderItems.filter((li) => li.order_id === o.id);
        const cogs = orderItemsForOrder.reduce((sum, li) => {
          const inv = li.inventory_item_id
            ? workspace.inventoryItems.find((i) => i.id === li.inventory_item_id)
            : undefined;
          return sum + (inv?.cost_basis ?? 0) * li.quantity;
        }, 0);
        const net = computeOrderAccounting(o, cogs).netProfit;
        return (
          <span
            className={`tabular-nums text-xs font-semibold whitespace-nowrap ${
              net >= 0 ? 'text-emerald-700' : 'text-rose-600'
            }`}
          >
            {formatMoneyOrDash(net, currencyCtx.baseCurrency)}
          </span>
        );
      },
    },
    {
      id: 'ordered_at',
      header: 'Date',
      accessor: (o) => new Date(o.ordered_at).getTime(),
      sortable: true,
      render: (o) => (
        <span className="tabular-nums text-xs text-slate-500 whitespace-nowrap">
          {new Date(o.ordered_at).toLocaleDateString()}
        </span>
      ),
    },
  ];

  const orderFilters: DataTableFilterDef<Order>[] = [
    {
      id: 'platform',
      label: 'Channel',
      allLabel: 'Channels',
      options: [
        {value: 'ebay', label: 'eBay'},
        {value: 'tcgplayer', label: 'TCGplayer'},
        {value: 'shopify', label: 'Shopify'},
        {value: 'wix', label: 'Wix'},
        {value: 'square', label: 'Square'},
        {value: 'mana_pool', label: 'Mana Pool'},
        {value: 'woocommerce', label: 'WooCommerce'},
        {value: 'cardmarket', label: 'Cardmarket'},
        {value: 'manual', label: 'In-Store POS'},
      ],
      predicate: (row, val) => row.platform === val,
    },
    {
      id: 'status',
      label: 'Status',
      allLabel: 'Statuses',
      options: [
        {value: 'imported', label: 'Imported'},
        {value: 'picked', label: 'Picked'},
        {value: 'packed', label: 'Packed'},
        {value: 'tracking_exported', label: 'Tracking Exported'},
        {value: 'confirmed_shipped', label: 'Confirmed Shipped'},
        {value: 'needs_attention', label: 'Needs Attention'},
        {value: 'paid', label: 'Paid'},
        {value: 'pending', label: 'Pending'},
        {value: 'shipped', label: 'Shipped'},
        {value: 'canceled', label: 'Canceled'},
        {value: 'refunded', label: 'Refunded'},
      ],
      predicate: (row, val) => row.status === val,
    },
  ];

  const pulledCount = pickListRows.filter((r) => pulledRowIds[r.rowId]).length;
  const pullProgressPct =
    pickListRows.length > 0 ? Math.round((pulledCount / pickListRows.length) * 100) : 0;

  return (
    <div className="space-y-6">
      <PageHeaderCard className="print:hidden">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Orders &amp; Pull Sheets
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Track orders across eBay, Shopify, Wix, Square, and in-store counter sales, then print slot-sorted pull sheets for fast packing.
            </p>
          </div>
          <div
            role="tablist"
            aria-label="Orders view"
            className="relative grid w-fit grid-cols-2 rounded-full bg-slate-100 p-1"
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/2)] rounded-full bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
              style={{transform: `translateX(${subTab === 'orders' ? 0 : 100}%)`}}
            />
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'orders'}
              onClick={() => setSubTab('orders')}
              className={`relative z-10 inline-flex min-h-[38px] sm:min-h-[34px] items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                subTab === 'orders'
                  ? 'text-slate-900'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>Orders ({workspace.orders.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'pick_list'}
              onClick={() => setSubTab('pick_list')}
              className={`relative z-10 inline-flex min-h-[38px] sm:min-h-[34px] items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                subTab === 'pick_list'
                  ? 'text-slate-900'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5" />
              <span>Pull Sheet ({pickListRows.length})</span>
            </button>
          </div>
        </div>
        {subTab === 'orders' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="hidden items-center gap-2.5 sm:flex">
              <Button
                type="button"
                variant="secondary"
                size="compact"
                onClick={() => setImportCsvModalOpen(true)}
                icon={<Upload className="h-3.5 w-3.5" />}
                className="motion-safe:transition-colors"
              >
                Import Shipping CSV
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="compact"
                disabled={workspace.orders.length === 0}
                onClick={() => handleExportTrackingCsv()}
                icon={<Download className="h-3.5 w-3.5" />}
                className="motion-safe:transition-colors disabled:cursor-not-allowed disabled:opacity-50"
              >
                Export Tracking CSV
              </Button>
            </div>
            <details className="relative sm:hidden">
              <summary className="inline-flex min-h-[44px] cursor-pointer list-none items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
                More
                <ChevronDown className="h-3.5 w-3.5" />
              </summary>
              <div className="absolute right-0 z-20 mt-1 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                <button
                  type="button"
                  onClick={() => setImportCsvModalOpen(true)}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Shipping CSV
                </button>
                <button
                  type="button"
                  disabled={workspace.orders.length === 0}
                  onClick={() => handleExportTrackingCsv()}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export Tracking CSV
                </button>
              </div>
            </details>
            <Button
              type="button"
              variant="primary"
              size="compact"
              onClick={() => setRecordOrderOpen(true)}
              icon={<Plus className="h-3.5 w-3.5" />}
              className="motion-safe:transition-colors"
            >
              Record Order
            </Button>
          </div>
        )}
      </div>
      </PageHeaderCard>

      {subTab === 'orders' ? (
        <>
          {workspace.orders.length > 0 && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                {
                  label: 'To Pull',
                  value: fulfillmentKpis.toPull.toLocaleString(),
                  hint: 'Paid or pending, not yet packed',
                },
                {
                  label: 'To Ship',
                  value: fulfillmentKpis.toShip.toLocaleString(),
                  hint: 'Packed or tracking exported',
                },
                {
                  label: 'Completed (30D)',
                  value: fulfillmentKpis.completed30.toLocaleString(),
                  hint: 'Confirmed shipped in 30 days',
                },
                {
                  label: 'Revenue (30D)',
                  value: formatMoneyOrDash(fulfillmentKpis.revenue30, currencyCtx.baseCurrency),
                  hint: 'Order totals in last 30 days',
                },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  className="rounded-2xl border border-slate-200/80 bg-white px-3.5 py-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]"
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    {kpi.label}
                  </div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">
                    {kpi.value}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{kpi.hint}</div>
                </div>
              ))}
            </div>
          )}

          {trackingWarningConfirm && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    {trackingWarningConfirm.warnings.length} order(s) over $49.99 are missing a tracking number:
                  </p>
                  <p className="mt-0.5 text-amber-800">
                    {trackingWarningConfirm.warnings
                      .map((w) => `#${w.orderNumber} ($${w.valueOfProducts.toFixed(2)})`)
                      .join(', ')}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTrackingWarningConfirm(null)}
                  className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Go Back &amp; Add Tracking
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void finalizeTrackingExport(
                      trackingWarningConfirm.filename,
                      trackingWarningConfirm.csvText,
                      trackingWarningConfirm.batchId,
                      trackingWarningConfirm.orderIds,
                    );
                    setTrackingWarningConfirm(null);
                  }}
                  className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
                >
                  Export Anyway
                </button>
              </div>
            </div>
          )}

          {unmatchedSkus.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  <h4 className="text-xs font-semibold text-slate-900">
                    Needs SKU Match ({unmatchedSkus.length})
                  </h4>
                </div>
                <span className="text-[11px] text-slate-600">
                  Link unmatched cards to save their TCGplayer ID for future imports &amp; pricing exports.
                </span>
              </div>
              <div className="divide-y divide-amber-200/70 rounded-lg border border-amber-200 bg-white">
                {unmatchedSkus.map((u) => (
                  <div
                    key={u.rowKey}
                    className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">{u.productName}</span>
                      <span className="ml-2 text-slate-500">
                        Order #{u.orderNumber} · {u.game || 'TCG'} · {u.setName || 'Unknown Set'} #{u.collectorNumber || '—'} · {u.condition} · {u.finish}
                      </span>
                      {u.tcgplayerId && (
                        <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                          ID: {u.tcgplayerId}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={skuLinkSelections[u.rowKey] ?? ''}
                        onChange={(e) =>
                          setSkuLinkSelections((prev) => ({
                            ...prev,
                            [u.rowKey]: e.target.value,
                          }))
                        }
                        aria-label={`Link inventory card for ${u.productName}`}
                        className="max-w-xs rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      >
                        <option value="">Select matching inventory card...</option>
                        {workspace.inventoryItems.map((inv) => (
                          <option key={inv.id} value={inv.id}>
                            {inv.title} ({inv.set_name} #{inv.card_number} · {inv.condition} · {inv.sku})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!skuLinkSelections[u.rowKey] || linkingRowKey === u.rowKey}
                        onClick={() => void handleLinkUnmatchedSku(u)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Link2 className="h-3 w-3" />
                        <span>Link SKU</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {trackingExportedOrders.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 shadow-xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold text-amber-950">
                    {trackingExportedOrders.length}{' '}
                    {trackingExportedOrders.length === 1 ? 'order' : 'orders'} exported for
                    tracking — confirm once uploaded to TCGplayer.
                  </p>
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    Orders remain pending upload until you confirm 0 rejected rows in TCGplayer Seller Portal.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQuickStatusPreset('pending_upload')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                >
                  <span>Pending Upload ({trackingExportedOrders.length})</span>
                </button>
                {trackingBatches.map((batch) => (
                  <button
                    key={batch.batchId}
                    type="button"
                    onClick={() =>
                      openConfirmUploadModal(
                        batch.orders.map((o) => o.id),
                        batch.batchId,
                      )
                    }
                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      Mark {batch.batchId} Uploaded ({batch.orders.length})
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {workspace.orders.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/80 bg-white px-6 py-10 text-center shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                <ShoppingBag className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">No orders yet</h3>
                <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
                  New sales from your connected channels and counter POS will appear here automatically.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {onOpenMarketplaces && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="compact"
                    onClick={onOpenMarketplaces}
                    icon={<Store className="h-3.5 w-3.5" />}
                  >
                    Check Marketplaces
                  </Button>
                )}
                <Button
                  type="button"
                  variant="primary"
                  size="compact"
                  onClick={() => setRecordOrderOpen(true)}
                  icon={<Plus className="h-3.5 w-3.5" />}
                >
                  Record Order
                </Button>
              </div>
            </div>
          ) : (
          <DataTable
            rows={displayedOrders}
            rowKey={(o) => o.id}
            columns={orderColumns}
            renderMobileCard={(o) => renderMobileOrderCard(o)}
            filters={orderFilters}
            filterLayout="sidebar"
            defaultSideFiltersCollapsed={true}
            itemLabel="orders"
            externalActiveFilterCount={quickStatusPreset !== 'all' ? 1 : 0}
            hasExternalFilter={quickStatusPreset !== 'all'}
            onClearExternalFilters={() => setQuickStatusPreset('all')}
            sidebarQuickFilters={
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Fulfillment Queue
                </div>
                {(
                  [
                    {id: 'all', label: 'All Orders'},
                    {id: 'open', label: 'Needs Upload / Open'},
                    {
                      id: 'pending_upload',
                      label: `Pending Upload (${trackingExportedOrders.length})`,
                    },
                    {id: 'needs_attention', label: 'Needs Attention'},
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setQuickStatusPreset(preset.id)}
                    className={`w-full text-left rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      quickStatusPreset === preset.id
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'text-slate-600 hover:bg-slate-100 border border-transparent'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            }
            selection={{
              selectedIds: selectedOrderIds,
              onChangeSelectedIds: setSelectedOrderIds,
            }}
            renderBulkBar={() => {
              const checkedIds = Object.keys(selectedOrderIds).filter(
                (id) => selectedOrderIds[id],
              );
              if (checkedIds.length === 0) return null;
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-emerald-900">
                      {checkedIds.length} selected · Shift+Click to select a range
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="compact"
                      onClick={() => setSelectedOrderIds({})}
                      className="px-2 text-emerald-900 hover:bg-emerald-100"
                    >
                      Clear
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      onClick={() =>
                        handleExportTrackingCsv(
                          workspace.orders.filter((o) => checkedIds.includes(o.id)),
                        )
                      }
                      icon={<Download className="h-3.5 w-3.5" />}
                    >
                      Export Tracking CSV
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="compact"
                      onClick={() =>
                        openConfirmUploadModal(checkedIds, `${checkedIds.length} Selected`)
                      }
                      icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                    >
                      Mark Uploaded to TCGplayer ({checkedIds.length})
                    </Button>
                  </div>
                </div>
              );
            }}
            searchPlaceholder="Search by order #, buyer name, or channel..."
            searchAccessor={(o) =>
              `${o.external_order_id} ${o.buyer_name} ${CHANNEL_LABELS[o.platform]} ${o.status} ${o.tracking_export_batch_id ?? ''}`
            }
            defaultSort={
              quickStatusPreset === 'open'
                ? {columnId: 'ordered_at', direction: 'asc'}
                : {columnId: 'ordered_at', direction: 'desc'}
            }
            emptyTitle="No matching orders"
            emptyDescription="New sales from your connected channels and counter POS will appear here automatically."
            toolbarLeft={
              quickStatusPreset !== 'all' ? (
                <div className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 whitespace-nowrap">
                  <span>
                    {quickStatusPreset === 'open'
                      ? 'Showing Needs Upload / Open (Oldest First)'
                      : quickStatusPreset === 'pending_upload'
                        ? 'Showing Pending Upload (Tracking Exported)'
                        : 'Showing Needs Attention'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuickStatusPreset('all')}
                    className="text-blue-700 underline hover:text-blue-900"
                  >
                    Show All
                  </button>
                </div>
              ) : undefined
            }
          />
          )}

          {confirmUploadModal && (
            <div
              ref={confirmDialogRef}
              tabIndex={-1}
              onClick={(e) => {
                if (e.target === e.currentTarget && !confirmBusy) setConfirmUploadModal(null);
              }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="confirm-upload-title"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 outline-none"
            >
              <div className="max-h-[100dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 id="confirm-upload-title" className="text-sm font-bold text-slate-900">
                      Mark Uploaded to TCGplayer
                    </h3>
                    <p className="text-xs text-slate-600 mt-1">
                      Confirming{' '}
                      <span className="font-semibold text-slate-900">
                        {confirmUploadModal.orderIds.length}{' '}
                        {confirmUploadModal.orderIds.length === 1 ? 'order' : 'orders'}
                      </span>{' '}
                      ({confirmUploadModal.batchLabel}).
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setConfirmUploadModal(null)}
                    aria-label="Close confirmation dialog"
                    className="-mr-1 -mt-1 shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={uploadConfirmedChecked}
                    onChange={(e) => setUploadConfirmedChecked(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span className="text-xs text-slate-800 leading-relaxed">
                    I uploaded this CSV under{' '}
                    <span className="font-semibold">TCGplayer Orders → Import Tracking</span> and saw{' '}
                    <span className="font-semibold">0 rejected rows</span>.
                  </span>
                </label>

                {showFailedUploadPanel && (
                  <div className="rounded-xl border border-red-200 bg-red-50/70 p-3 space-y-2.5">
                    <label className="block text-xs font-semibold text-red-900">
                      Optional failure note (carrier / rejected row reason)
                    </label>
                    <input
                      type="text"
                      value={failedUploadNote}
                      onChange={(e) => setFailedUploadNote(e.target.value)}
                      placeholder="e.g., Order #1234 rejected: invalid carrier code"
                      className="w-full rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-red-400 focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="compact"
                        onClick={() =>
                          handleExportTrackingCsv(
                            workspace.orders.filter((o) =>
                              confirmUploadModal.orderIds.includes(o.id),
                            ),
                          )
                        }
                        icon={<Download className="h-3.5 w-3.5" />}
                      >
                        Re-export Tracking CSV
                      </Button>
                      <Button
                        type="button"
                        variant="dangerSolid"
                        size="compact"
                        disabled={confirmBusy}
                        onClick={() => void handleFlagFailedRows()}
                      >
                        Flag Needs Attention
                      </Button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 pb-[max(0.25rem,env(safe-area-inset-bottom))]">
                  <Button
                    type="button"
                    variant="ghost"
                    size="compact"
                    onClick={() => setShowFailedUploadPanel((v) => !v)}
                    className="px-1 text-red-700 underline hover:bg-red-50 hover:text-red-900"
                  >
                    {showFailedUploadPanel ? 'Hide failure options' : 'Some rows failed'}
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      onClick={() => setConfirmUploadModal(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="compact"
                      disabled={!uploadConfirmedChecked || confirmBusy}
                      onClick={() => void handleConfirmShipped()}
                    >
                      {confirmBusy ? 'Confirming...' : 'Confirm Shipped'}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div
                  role="tablist"
                  aria-label="Pull sheet sort order"
                  className="relative grid grid-cols-2 rounded-full bg-slate-100 p-1"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/2)] rounded-full bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
                    style={{transform: `translateX(${sortMode === 'by_location' ? 0 : 100}%)`}}
                  />
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sortMode === 'by_location'}
                    onClick={() => setSortMode('by_location')}
                    className={`relative z-10 min-h-[44px] sm:min-h-[36px] px-3 py-1 text-xs font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      sortMode === 'by_location' ? 'text-slate-900' : 'text-slate-600'
                    }`}
                  >
                    Storage Walk Order
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sortMode === 'alphabetical'}
                    onClick={() => setSortMode('alphabetical')}
                    className={`relative z-10 min-h-[44px] sm:min-h-[36px] px-3 py-1 text-xs font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      sortMode === 'alphabetical' ? 'text-slate-900' : 'text-slate-600'
                    }`}
                  >
                    Card Name (A–Z)
                  </button>
                </div>

                <select
                  value={channelFilter}
                  onChange={(e) => setChannelFilter(e.target.value as 'all' | OrderPlatform)}
                  aria-label="Filter pull sheet by channel"
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none sm:min-h-[36px]"
                >
                  <option value="all">All Channels</option>
                  <option value="ebay">eBay</option>
                  <option value="shopify">Shopify</option>
                  <option value="wix">Wix</option>
                  <option value="square">Square</option>
                  <option value="manual">In-Store POS</option>
                </select>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                  <label className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 cursor-pointer sm:min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={includePaid}
                      onChange={(e) => setIncludePaid(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span className="font-medium">Paid</span>
                  </label>
                  <label className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 cursor-pointer sm:min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={includePending}
                      onChange={(e) => setIncludePending(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span className="font-medium">Pending</span>
                  </label>
                  <label className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 cursor-pointer sm:min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={includePacked}
                      onChange={(e) => setIncludePacked(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span className="font-medium">Packed</span>
                  </label>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pickListRows.length === 0}
                  onClick={handleDownloadCsv}
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap motion-safe:transition-colors"
                >
                  <Download className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Export CSV</span>
                </button>
                <Button
                  type="button"
                  variant="primary"
                  size="compact"
                  disabled={pickListRows.length === 0}
                  onClick={() => setPrintModalOpen(true)}
                  icon={<Printer className="h-3.5 w-3.5" />}
                  className="motion-safe:transition-colors"
                >
                  Print Pull Sheet
                </Button>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckSquare className="h-4 w-4 text-emerald-600" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Pull Sheet
                  </h3>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-slate-700">
                    {pulledCount} of {pickListRows.length} {pickListRows.length === 1 ? 'item' : 'items'} pulled
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const code = verifyPullInput.trim().toUpperCase();
                      if (!code) return;
                      const match = pickListRows.find(
                        (r) =>
                          !pulledRowIds[r.rowId] &&
                          ((r.internalSku && r.internalSku.toUpperCase() === code) ||
                            r.sku.toUpperCase() === code),
                      );
                      if (match) {
                        setPulledRowIds((prev) => ({...prev, [match.rowId]: true}));
                        setVerifyPullInput('');
                        showToast(
                          `Verified pull: ${match.title} (${match.internalSku ?? match.sku})`,
                          'success',
                        );
                      } else {
                        showToast(
                          `No unpulled item matches "${code}". Check for lookalike foil/reprint.`,
                          'error',
                        );
                      }
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      value={verifyPullInput}
                      onChange={(e) => setVerifyPullInput(e.target.value)}
                      placeholder="Scan/type internal SKU..."
                      aria-label="Verify pull by internal SKU"
                      className="min-h-[44px] w-44 rounded-lg border border-slate-200 bg-white px-2.5 text-base font-medium text-slate-800 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none sm:min-h-[36px] sm:text-sm"
                    />
                    <button
                      type="submit"
                      className="min-h-[44px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 sm:min-h-[36px]"
                    >
                      Verify Pull
                    </button>
                  </form>
                  <span className="text-xs text-slate-500">
                    Sorted{' '}
                    {sortMode === 'by_location'
                      ? 'by walk order'
                      : sortMode === 'alphabetical'
                        ? 'alphabetically'
                        : 'by order number'}
                  </span>
                </div>
              </div>

              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-600 motion-safe:transition-all motion-safe:duration-300"
                  style={{width: `${pullProgressPct}%`}}
                />
              </div>
            </div>

            {pickListRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No open order lines match the selected statuses and channel filter.
              </div>
            ) : (
              <>
                <div className="divide-y divide-slate-200 md:hidden">
                  {pickListRows.map((row) => {
                    const checked = Boolean(pulledRowIds[row.rowId]);
                    const matchedInv = workspace.inventoryItems.find(
                      (i) => i.sku === row.sku || i.title === row.title,
                    );
                    return (
                      <div
                        key={row.rowId}
                        className={`flex items-start gap-2 p-3.5 ${
                          checked ? 'bg-emerald-50/35' : 'bg-white'
                        }`}
                      >
                        <CompactCardThumb
                          src={matchedInv ? resolveInventoryThumbnailUrl(matchedInv) : null}
                          title={row.title}
                          category={matchedInv?.category ?? 'Card'}
                        />
                        <label className="flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-start justify-center pt-1.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setPulledRowIds((prev) => ({
                                ...prev,
                                [row.rowId]: e.target.checked,
                              }))
                            }
                            aria-label={`Mark ${row.title} pulled`}
                            className="h-5 w-5 rounded border-slate-300 text-emerald-600"
                          />
                        </label>
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className="inline-flex shrink-0 items-center rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-bold tabular-nums text-slate-900">
                                {row.locationSlot}
                                {row.slotPosition !== null
                                  ? ` · #${String(row.slotPosition).padStart(3, '0')}`
                                  : ''}
                              </span>
                              <span
                                className={`min-w-0 truncate text-sm font-semibold ${
                                  checked ? 'text-slate-400 line-through' : 'text-slate-900'
                                }`}
                              >
                                {row.title}
                              </span>
                            </div>
                            <span className="shrink-0 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700">
                              ×{row.quantity}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                            {row.setName && <span className="truncate">{row.setName}</span>}
                            {row.sku && <span className="tabular-nums">{row.sku}</span>}
                            <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                              {row.condition}
                            </span>
                            <FinishBadge finish={row.finish} />
                            <span className="tabular-nums font-semibold text-slate-700">
                              #{row.externalOrderId}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-slate-500">
                              <MarketplaceChannelBadge platform={row.platform} />
                              <span className="truncate">{row.buyerName}</span>
                            </div>
                            <Button
                              type="button"
                              variant={checked ? 'secondary' : 'primary'}
                              size="compact"
                              onClick={() =>
                                setPulledRowIds((prev) => ({
                                  ...prev,
                                  [row.rowId]: !checked,
                                }))
                              }
                              className="min-h-[44px] shrink-0"
                            >
                              {checked ? 'Picked ✓' : 'Mark Picked'}
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 w-14">Pull</th>
                      <th className="px-4 py-2.5">Slot</th>
                      <th className="px-4 py-2.5">Card</th>
                      <th className="px-4 py-2.5">Order / Channel</th>
                      <th className="px-5 py-2.5 text-right">Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pickListRows.map((row) => {
                      const checked = Boolean(pulledRowIds[row.rowId]);
                      const matchedInv = workspace.inventoryItems.find(
                        (i) => i.sku === row.sku || i.title === row.title,
                      );
                      return (
                        <tr
                          key={row.rowId}
                          className={`motion-safe:transition-colors ${
                            checked ? 'bg-emerald-50/35 text-slate-400' : 'hover:bg-slate-50/70'
                          }`}
                        >
                          <td className="px-3 py-2">
                            <label className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl hover:bg-slate-100 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setPulledRowIds((prev) => ({
                                    ...prev,
                                    [row.rowId]: e.target.checked,
                                  }))
                                }
                                aria-label={`Mark ${row.title} pulled`}
                                className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                              />
                            </label>
                          </td>
                          <td className="px-4 py-3 tabular-nums text-xs text-slate-900 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex items-center rounded-lg border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-bold tabular-nums text-slate-900">
                                {row.locationSlot}
                                {row.slotPosition !== null
                                  ? ` · #${String(row.slotPosition).padStart(3, '0')}`
                                  : ''}
                              </span>
                              {row.inventoryItemId && onReassignItemLocation && (
                                <button
                                  type="button"
                                  aria-label="Reassign location"
                                  title="Reassign location"
                                  onClick={() =>
                                    setEditingBinRowId((prev) =>
                                      prev === row.rowId ? null : row.rowId,
                                    )
                                  }
                                  className="inline-flex min-h-[28px] min-w-[28px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                            {editingBinRowId === row.rowId &&
                              row.inventoryItemId &&
                              onReassignItemLocation && (
                                <div className="mt-1.5">
                                  <select
                                    defaultValue={matchedInv?.location_id ?? ''}
                                    aria-label={`Select new bin for ${row.title}`}
                                    onChange={async (e) => {
                                      const nextLocId = e.target.value;
                                      setEditingBinRowId(null);
                                      if (!nextLocId || !row.inventoryItemId) return;
                                      await onReassignItemLocation(row.inventoryItemId, nextLocId);
                                      showToast(`Reassigned ${row.title} to new bin.`, 'success');
                                    }}
                                    className="min-h-[30px] rounded-lg border border-emerald-400 bg-white px-2 py-0.5 text-xs font-medium text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                                  >
                                    <option value="">Choose bin...</option>
                                    {workspace.storageLocations.map((loc) => (
                                      <option key={loc.id} value={loc.id}>
                                        {loc.prefix} ({loc.name})
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            <div className="mt-0.5 font-normal text-[11px] text-slate-500">
                              {row.locationName}
                              {row.internalSku ? ` · ${row.internalSku}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              {matchedInv?.image_url ? (
                                <img
                                  src={matchedInv.image_url}
                                  alt={row.title}
                                  loading="lazy"
                                  className="h-[50px] w-[36px] shrink-0 rounded-lg border border-slate-200 object-cover"
                                />
                              ) : (
                                <div className="flex h-[50px] w-[36px] shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-slate-300">
                                  <ImageIcon className="h-3.5 w-3.5" />
                                </div>
                              )}
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-slate-900">{row.title}</span>
                                  {normalizeLanguage(row.language) !== 'EN' && (
                                    <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                                      {getLanguageShortBadge(row.language)}
                                    </span>
                                  )}
                                  <FinishBadge finish={row.finish} />
                                  <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                    {row.condition}
                                  </span>
                                </div>
                                <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                                  {row.sku} {row.setName ? `· ${row.setName}` : ''}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="tabular-nums font-semibold text-slate-800">
                                #{row.externalOrderId}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ORDER_STATUS_PILLS[row.orderStatus]}`}
                              >
                                {ORDER_STATUS_LABELS[row.orderStatus]}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-slate-500">
                              <MarketplaceChannelBadge platform={row.platform} />
                              <span>· {row.buyerName}</span>
                            </div>
                          </td>
                          <td className="px-5 py-3 text-right tabular-nums font-bold text-slate-900">
                            {row.quantity}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </>
            )}
          </div>
          <PullSheetPrintModal
            open={printModalOpen}
            onClose={() => setPrintModalOpen(false)}
            rows={pickListRows}
            storeName={workspace.organization.name}
            sortMode={sortMode}
            onChangeSortMode={setSortMode}
          />
        </div>
      )}

      <RecordOrderModal
        open={recordOrderOpen}
        workspace={workspace}
        onClose={() => setRecordOrderOpen(false)}
        onSubmit={handleRecordOrderSubmit}
      />

      <ImportShippingCsvModal
        open={importCsvModalOpen}
        csvText={tcgCsvText}
        onChangeCsvText={setTcgCsvText}
        parsePreview={tcgParsePreview}
        importing={tcgImporting}
        onCommitImport={handleCommitTcgImport}
        onClose={() => setImportCsvModalOpen(false)}
      />
    </div>
  );
}

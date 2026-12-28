import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  ClipboardList,
  Download,
  Image as ImageIcon,
  Link2,
  Printer,
  RotateCcw,
  ShoppingBag,
  Upload,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useState, type ChangeEvent, type DragEvent, type FormEvent} from 'react';
import {PullSheetPrintModal} from '@/src/components/orders/PullSheetPrintModal';
import {FinishBadge, MarketplaceChannelBadge} from '@/src/components/ui/CardTableCells';
import {DataTable, type DataTableColumn, type DataTableFilterDef} from '@/src/components/ui/DataTable';
import {InlineSavedCheck, useToast} from '@/src/components/ui/ToastProvider';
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
  onSimulateOrder: (params: {
    platform: OrderPlatform;
    inventoryItemId: string;
    quantity: number;
    buyerName: string;
  }) => Promise<void>;
  onUpdateOrderStatus: (order: Order, nextStatus: Order['status']) => Promise<void>;
  onBulkUpdateOrders?: (orders: Order[]) => Promise<void>;
  onUpdateOrderTracking?: (order: Order, trackingNumber: string, carrier: string) => Promise<void>;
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

export function OrdersPickListView({
  workspace,
  initialStatusFilter,
  onStatusFilterConsumed,
  onSimulateOrder,
  onUpdateOrderStatus,
  onBulkUpdateOrders,
  onUpdateOrderTracking,
  onImportTcgplayerOrders,
  onLinkTcgplayerSku,
}: OrdersPickListViewProps) {
  const {showToast} = useToast();
  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );

  const [subTab, setSubTab] = useState<'orders' | 'pick_list'>('orders');
  const [orderItemId, setOrderItemId] = useState(
    workspace.inventoryItems.find((i) => i.quantity > 0)?.id ?? '',
  );
  const [orderPlatform, setOrderPlatform] = useState<OrderPlatform>('ebay');
  const [orderQty, setOrderQty] = useState('1');
  const [buyerName, setBuyerName] = useState('Walk-In / Online Collector');
  const [orderError, setOrderError] = useState<string | null>(null);
  const [savedOrderId, setSavedOrderId] = useState<string | null>(null);
  const [quickStatusPreset, setQuickStatusPreset] = useState<string>(initialStatusFilter ?? 'all');

  // TCGplayer CSV Round-Trip state
  const [tcgCsvText, setTcgCsvText] = useState('');
  const [tcgDragActive, setTcgDragActive] = useState(false);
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

  useEffect(() => {
    if (initialStatusFilter) {
      setQuickStatusPreset(initialStatusFilter);
      setSubTab('orders');
      onStatusFilterConsumed?.();
    }
  }, [initialStatusFilter, onStatusFilterConsumed]);

  // Pick List Generator controls (defaulting to Paid + Pending across all channels)
  const [sortMode, setSortMode] = useState<PickListSortMode>('by_location');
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
      storageLocations: workspace.storageLocations,
      includeStatuses: statuses,
      platformFilter: channelFilter,
      sortMode,
    });
  }, [
    workspace.orders,
    workspace.orderItems,
    workspace.inventoryItems,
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

  const tcgParsePreview: TcgplayerOrderCsvParseResult | null = useMemo(() => {
    if (!tcgCsvText.trim()) return null;
    return parseTcgplayerOrderCsv(tcgCsvText, workspace.inventoryItems, workspace.orders);
  }, [tcgCsvText, workspace.inventoryItems, workspace.orders]);

  const handleTcgCsvFile = async (file: File) => {
    const text = await file.text();
    setTcgCsvText(text);
  };

  const handleTcgDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setTcgDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await handleTcgCsvFile(file);
    }
  };

  const handleTcgFileInput = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await handleTcgCsvFile(file);
    }
    e.target.value = '';
  };

  const handleCommitTcgImport = async () => {
    if (!tcgParsePreview || !onImportTcgplayerOrders) return;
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
        return;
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
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to import TCGplayer orders.',
        'error',
      );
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

  const handleOrderSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setOrderError(null);
    try {
      await onSimulateOrder({
        platform: orderPlatform,
        inventoryItemId: orderItemId,
        quantity: Math.max(1, Number.parseInt(orderQty, 10) || 1),
        buyerName: buyerName.trim() || 'Online Buyer',
      });
      showToast(
        'Order recorded — stock deducted and connected channels queued to update.',
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Order could not be processed';
      setOrderError(msg);
      showToast(msg, 'error');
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
      render: (o) => <span className="text-sm text-slate-800">{o.buyer_name}</span>,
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
        return <span className="tabular-nums text-xs font-medium text-slate-700">{count}</span>;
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
            <select
              value={o.status}
              onChange={(e) => void handleStatusChange(o, e.target.value as Order['status'])}
              aria-label={`Status for order ${o.external_order_id}`}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none"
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
            placeholder={o.carrier ? `Shipped (${o.carrier})` : 'Tracking #'}
            aria-label={`Tracking number for order ${o.external_order_id}`}
            onBlur={(e) => {
              const nextVal = e.target.value.trim();
              if (nextVal !== (o.tracking_number ?? '') && onUpdateOrderTracking) {
                void onUpdateOrderTracking(o, nextVal, o.carrier ?? '');
              }
            }}
            className="w-32 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs tabular-nums text-slate-800 focus:border-emerald-600 focus:outline-none"
          />
        </div>
      ),
    },
    {
      id: 'fees',
      header: 'Fees',
      accessor: (o) => o.fee_amount,
      sortable: true,
      align: 'right',
      render: (o) => (
        <span className="tabular-nums text-xs text-slate-600 whitespace-nowrap">
          {formatMoneyOrDash(o.fee_amount, currencyCtx.baseCurrency)}
        </span>
      ),
    },
    {
      id: 'total',
      header: 'Order Total',
      accessor: (o) => o.total_amount,
      sortable: true,
      align: 'right',
      render: (o) => (
        <span className="tabular-nums text-sm font-semibold text-slate-900 whitespace-nowrap">
          {formatMoneyOrDash(o.total_amount, currencyCtx.baseCurrency)}
        </span>
      ),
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
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] print:hidden">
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
          className="relative grid grid-cols-2 rounded-full bg-slate-100 p-1"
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

      {subTab === 'orders' ? (
        <>
          {/* Import TCGplayer Orders (Drag & Drop CSV) */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Import TCGplayer Orders</h3>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Upload TCGplayer&apos;s Export Shipping CSV to import orders, deduct inventory, flag high-value shipments, and generate slot-sorted pull sheets.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleExportTrackingCsv()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export TCGplayer Tracking CSV</span>
              </button>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setTcgDragActive(true);
              }}
              onDragLeave={() => setTcgDragActive(false)}
              onDrop={(e) => void handleTcgDrop(e)}
              className={`rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors ${
                tcgDragActive
                  ? 'border-emerald-500 bg-emerald-50/50'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <Upload className="mx-auto h-5 w-5 text-slate-400" />
              <p className="mt-1.5 text-xs font-medium text-slate-700">
                Drag and drop a TCGplayer Export Shipping CSV here, or{' '}
                <label className="cursor-pointer font-semibold text-emerald-700 underline hover:text-emerald-800">
                  choose a file
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(e) => void handleTcgFileInput(e)}
                    className="sr-only"
                  />
                </label>
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Re-uploading the same CSV safely skips already-imported Order Numbers.
              </p>
            </div>

            {tcgParsePreview && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-semibold text-slate-900">
                      Preview: {tcgParsePreview.totalOrders} total order(s)
                    </span>
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-semibold text-emerald-800">
                      {tcgParsePreview.newOrders} new
                    </span>
                    <span className="rounded-full bg-slate-200 px-2.5 py-0.5 font-semibold text-slate-700">
                      {tcgParsePreview.duplicateOrders} already imported (skipped)
                    </span>
                    {tcgParsePreview.unmatchedItems.length > 0 && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-800">
                        {tcgParsePreview.unmatchedItems.length} Needs SKU Match
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTcgCsvText('')}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={tcgImporting}
                      onClick={() => void handleCommitTcgImport()}
                      className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {tcgImporting
                        ? 'Importing...'
                        : `Import ${tcgParsePreview.newOrders} Order(s)`}
                    </button>
                  </div>
                </div>
                {tcgParsePreview.warnings.length > 0 && (
                  <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    {tcgParsePreview.warnings.join(' ')}
                  </div>
                )}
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
          </div>

          <form
            onSubmit={handleOrderSubmit}
            className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4"
          >
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Record a Sale or Test Order
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Automatically deducts inventory counts and updates remaining quantities across all connected sales channels so you never oversell.
              </p>
            </div>

            {orderError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {orderError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <select
                value={orderItemId}
                onChange={(e) => setOrderItemId(e.target.value)}
                aria-label="Select card for order"
                className="sm:col-span-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
              >
                {workspace.inventoryItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} ({item.location_slot ?? 'No Slot'} · Qty {item.quantity})
                  </option>
                ))}
              </select>
              <select
                value={orderPlatform}
                onChange={(e) => setOrderPlatform(e.target.value as OrderPlatform)}
                aria-label="Sales channel"
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
              >
                <option value="ebay">eBay</option>
                <option value="shopify">Shopify</option>
                <option value="wix">Wix</option>
                <option value="square">Square</option>
                <option value="manual">In-Store POS</option>
              </select>
              <input
                type="number"
                min={1}
                value={orderQty}
                onChange={(e) => setOrderQty(e.target.value)}
                aria-label="Quantity"
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums focus:border-emerald-600 focus:outline-none"
                placeholder="Qty"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="text"
                value={buyerName}
                onChange={(e) => setBuyerName(e.target.value)}
                placeholder="Buyer Name"
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm flex-1 max-w-xs focus:border-emerald-600 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!orderItemId}
                className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 motion-safe:transition-colors"
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                <span>Record Order</span>
              </button>
            </div>
          </form>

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
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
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

          <DataTable
            rows={displayedOrders}
            rowKey={(o) => o.id}
            columns={orderColumns}
            filters={orderFilters}
            filterLayout="sidebar"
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
                  <span className="text-xs font-semibold text-emerald-900">
                    {checkedIds.length} selected · Shift+Click to select a range
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        openConfirmUploadModal(checkedIds, `${checkedIds.length} Selected`)
                      }
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Mark Uploaded to TCGplayer ({checkedIds.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleExportTrackingCsv(
                          workspace.orders.filter((o) => checkedIds.includes(o.id)),
                        )
                      }
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Export Tracking CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedOrderIds({})}
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-2"
                    >
                      Clear
                    </button>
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

          {confirmUploadModal && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="confirm-upload-title"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
            >
              <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl space-y-4">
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
                  <button
                    type="button"
                    onClick={() => setConfirmUploadModal(null)}
                    aria-label="Close confirmation dialog"
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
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
                      <button
                        type="button"
                        onClick={() =>
                          handleExportTrackingCsv(
                            workspace.orders.filter((o) =>
                              confirmUploadModal.orderIds.includes(o.id),
                            ),
                          )
                        }
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Re-export Tracking CSV</span>
                      </button>
                      <button
                        type="button"
                        disabled={confirmBusy}
                        onClick={() => void handleFlagFailedRows()}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        <span>Flag Needs Attention</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowFailedUploadPanel((v) => !v)}
                    className="text-xs font-semibold text-red-700 hover:text-red-900 underline"
                  >
                    {showFailedUploadPanel ? 'Hide failure options' : 'Some rows failed'}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmUploadModal(null)}
                      className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!uploadConfirmedChecked || confirmBusy}
                      onClick={() => void handleConfirmShipped()}
                      className="min-h-[40px] rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {confirmBusy ? 'Confirming...' : 'Confirm Shipped'}
                    </button>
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
                    className={`relative z-10 min-h-[36px] sm:min-h-[32px] px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                      sortMode === 'by_location' ? 'text-slate-900' : 'text-slate-600'
                    }`}
                  >
                    Sort by Location
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sortMode === 'by_order'}
                    onClick={() => setSortMode('by_order')}
                    className={`relative z-10 min-h-[36px] sm:min-h-[32px] px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                      sortMode === 'by_order' ? 'text-slate-900' : 'text-slate-600'
                    }`}
                  >
                    Group by Order
                  </button>
                </div>

                <select
                  value={channelFilter}
                  onChange={(e) => setChannelFilter(e.target.value as 'all' | OrderPlatform)}
                  aria-label="Filter pull sheet by channel"
                  className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
                >
                  <option value="all">All Channels</option>
                  <option value="ebay">eBay</option>
                  <option value="shopify">Shopify</option>
                  <option value="wix">Wix</option>
                  <option value="square">Square</option>
                  <option value="manual">In-Store POS</option>
                </select>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                  <label className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includePaid}
                      onChange={(e) => setIncludePaid(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span className="font-medium">Paid</span>
                  </label>
                  <label className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includePending}
                      onChange={(e) => setIncludePending(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span className="font-medium">Pending</span>
                  </label>
                  <label className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 cursor-pointer">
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
                <button
                  type="button"
                  disabled={pickListRows.length === 0}
                  onClick={() => setPrintModalOpen(true)}
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 whitespace-nowrap motion-safe:transition-colors"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print Pull Sheet</span>
                </button>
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
                <span className="text-xs text-slate-500">
                  Sorted {sortMode === 'by_location' ? 'by shelf slot' : 'by order number'}
                </span>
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
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 w-14">Pull</th>
                      <th className="px-4 py-2.5">Slot</th>
                      <th className="px-4 py-2.5">Card</th>
                      <th className="px-4 py-2.5">Condition</th>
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
                          <td className="px-4 py-3 tabular-nums text-xs font-bold text-slate-900 whitespace-nowrap">
                            <div>{row.locationSlot}</div>
                            <div className="font-normal text-[11px] text-slate-500">
                              {row.locationName}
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
                          <td className="px-4 py-3 text-xs font-semibold text-slate-700">
                            {row.condition}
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
    </div>
  );
}

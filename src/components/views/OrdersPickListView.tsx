import {
  CheckSquare,
  ClipboardList,
  Download,
  Image as ImageIcon,
  Printer,
  ShoppingBag,
} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {PullSheetPrintModal} from '@/src/components/orders/PullSheetPrintModal';
import {FinishBadge, MarketplaceChannelBadge} from '@/src/components/ui/CardTableCells';
import {DataTable, type DataTableColumn, type DataTableFilterDef} from '@/src/components/ui/DataTable';
import {InlineSavedCheck, useToast} from '@/src/components/ui/ToastProvider';
import {formatMoneyOrDash, getOrgCurrencyContext} from '@/src/lib/currency';
import {
  buildPickListRows,
  exportPickListCsv,
  type PickListSortMode,
} from '@/src/lib/orders/pickList';
import {getLanguageShortBadge, normalizeLanguage} from '@/src/lib/scanning/language';
import type {Order, OrderPlatform, TenantWorkspace} from '@/src/types/domain';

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
  packed: 'Packed',
  shipped: 'Shipped',
  canceled: 'Canceled',
  refunded: 'Refunded',
};

const ORDER_STATUS_PILLS: Record<Order['status'], string> = {
  paid: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  packed: 'bg-blue-50 text-blue-700 border-blue-200',
  shipped: 'bg-slate-100 text-slate-700 border-slate-200',
  canceled: 'bg-red-50 text-red-700 border-red-200',
  refunded: 'bg-red-50 text-red-700 border-red-200',
};

export function OrdersPickListView({
  workspace,
  initialStatusFilter,
  onStatusFilterConsumed,
  onSimulateOrder,
  onUpdateOrderStatus,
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
      return workspace.orders.filter((o) => o.status === 'paid' || o.status === 'pending');
    }
    return workspace.orders;
  }, [workspace.orders, quickStatusPreset]);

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
      render: (o) => (
        <span className="tabular-nums text-xs font-semibold text-slate-900 whitespace-nowrap">
          #{o.external_order_id}
        </span>
      ),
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
        <div className="inline-flex items-center gap-1.5">
          <select
            value={o.status}
            onChange={(e) => void handleStatusChange(o, e.target.value as Order['status'])}
            aria-label={`Status for order ${o.external_order_id}`}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none"
          >
            <option value="pending">Pending</option>
            <option value="paid">Paid</option>
            <option value="packed">Packed</option>
            <option value="shipped">Shipped</option>
            <option value="canceled">Canceled</option>
            <option value="refunded">Refunded</option>
          </select>
          <InlineSavedCheck visible={savedOrderId === o.id} />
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
        {value: 'shopify', label: 'Shopify'},
        {value: 'wix', label: 'Wix'},
        {value: 'square', label: 'Square'},
        {value: 'manual', label: 'In-Store POS'},
      ],
      predicate: (row, val) => row.platform === val,
    },
    {
      id: 'status',
      label: 'Status',
      options: [
        {value: 'paid', label: 'Paid'},
        {value: 'pending', label: 'Pending'},
        {value: 'packed', label: 'Packed'},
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

          <DataTable
            rows={displayedOrders}
            rowKey={(o) => o.id}
            columns={orderColumns}
            filters={orderFilters}
            searchPlaceholder="Search by order #, buyer name, or channel..."
            searchAccessor={(o) => `${o.external_order_id} ${o.buyer_name} ${CHANNEL_LABELS[o.platform]} ${o.status}`}
            defaultSort={{columnId: 'ordered_at', direction: 'desc'}}
            emptyTitle="No matching orders"
            emptyDescription="New sales from your connected channels and counter POS will appear here automatically."
            toolbarLeft={
              quickStatusPreset === 'open' ? (
                <div className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 whitespace-nowrap">
                  <span>Showing Open Orders (Paid & Pending)</span>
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

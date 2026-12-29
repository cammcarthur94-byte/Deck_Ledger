import {
  AlertTriangle,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {useFocusTrap} from '@/src/hooks/useFocusTrap';
import {getOrgCurrencyContext, formatMoneyOrDash} from '@/src/lib/currency';
import {calculatePlatformFees} from '@/src/lib/formatters';
import type {
  InventoryItem,
  Order,
  OrderPlatform,
  TenantWorkspace,
} from '@/src/types/domain';

export interface RecordOrderLineInput {
  inventoryItemId: string;
  quantity: number;
  unitPrice: number;
}

export interface RecordOrderSubmitPayload {
  platform: OrderPlatform;
  externalOrderId?: string;
  orderedAt?: string;
  status: Extract<Order['status'], 'pending' | 'paid' | 'shipped'>;
  buyerName: string;
  buyerEmail?: string;
  notes?: string;
  trackingNumber?: string;
  shippingAmount: number;
  items: RecordOrderLineInput[];
}

interface DraftLineItem {
  rowKey: string;
  inventoryItemId: string;
  quantity: number;
  unitPrice: string;
}

interface RecordOrderModalProps {
  open: boolean;
  workspace: TenantWorkspace;
  onClose: () => void;
  onSubmit: (payload: RecordOrderSubmitPayload) => Promise<void>;
}

const CHANNEL_OPTIONS: Array<{value: OrderPlatform; label: string}> = [
  {value: 'ebay', label: 'eBay'},
  {value: 'square', label: 'Square'},
  {value: 'shopify', label: 'Shopify'},
  {value: 'wix', label: 'Wix'},
  {value: 'manual', label: 'Walk-In'},
  {value: 'tcgplayer', label: 'TCGplayer'},
  {value: 'mana_pool', label: 'Mana Pool'},
  {value: 'woocommerce', label: 'WooCommerce'},
  {value: 'cardmarket', label: 'Cardmarket'},
];

const STATUS_OPTIONS: Array<{
  value: Extract<Order['status'], 'pending' | 'paid' | 'shipped'>;
  label: string;
}> = [
  {value: 'pending', label: 'Pending'},
  {value: 'paid', label: 'Paid'},
  {value: 'shipped', label: 'Shipped'},
];

function todayDateInputValue(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function RecordOrderModal({
  open,
  workspace,
  onClose,
  onSubmit,
}: RecordOrderModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open, onClose);

  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );

  const inStockItems = useMemo(
    () => workspace.inventoryItems.filter((i) => i.quantity > 0 && !i.deleted_at),
    [workspace.inventoryItems],
  );

  const inventoryById = useMemo(() => {
    const map = new Map<string, InventoryItem>();
    for (const item of workspace.inventoryItems) {
      map.set(item.id, item);
    }
    return map;
  }, [workspace.inventoryItems]);

  const [cardQuery, setCardQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [lines, setLines] = useState<DraftLineItem[]>([]);
  const [platform, setPlatform] = useState<OrderPlatform>('ebay');
  const [orderNumber, setOrderNumber] = useState('');
  const [orderDate, setOrderDate] = useState(todayDateInputValue);
  const [status, setStatus] = useState<'pending' | 'paid' | 'shipped'>('paid');
  const [buyerName, setBuyerName] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [shippingCharged, setShippingCharged] = useState('0.00');
  const [requireTrackingOverride, setRequireTrackingOverride] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCardQuery('');
    setDropdownOpen(false);
    setLines([]);
    setPlatform('ebay');
    setOrderNumber('');
    setOrderDate(todayDateInputValue());
    setStatus('paid');
    setBuyerName('');
    setBuyerEmail('');
    setTrackingNumber('');
    setNotes('');
    setShippingCharged('0.00');
    setRequireTrackingOverride(false);
    setError(null);
  }, [open]);

  const filteredCards = useMemo(() => {
    const q = cardQuery.trim().toLowerCase();
    const pool = q
      ? inStockItems.filter(
          (i) =>
            i.title.toLowerCase().includes(q) ||
            i.sku.toLowerCase().includes(q) ||
            (i.set_name ?? '').toLowerCase().includes(q) ||
            (i.location_slot ?? '').toLowerCase().includes(q),
        )
      : inStockItems;
    return pool.slice(0, 30);
  }, [cardQuery, inStockItems]);

  const handleAddCard = (item: InventoryItem) => {
    setError(null);
    setLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.inventoryItemId === item.id);
      if (existingIdx >= 0) {
        const existing = prev[existingIdx];
        const nextQty = Math.min(item.quantity, existing.quantity + 1);
        const updated = [...prev];
        updated[existingIdx] = {...existing, quantity: nextQty};
        return updated;
      }
      return [
        ...prev,
        {
          rowKey: `${item.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          inventoryItemId: item.id,
          quantity: 1,
          unitPrice: item.list_price.toFixed(2),
        },
      ];
    });
    setCardQuery('');
    setDropdownOpen(false);
  };

  const handleUpdateLineQty = (rowKey: string, nextQty: number) => {
    setError(null);
    setLines((prev) =>
      prev.map((l) => {
        if (l.rowKey !== rowKey) return l;
        const clamped = Math.max(1, Number.isFinite(nextQty) ? Math.floor(nextQty) : 1);
        return {...l, quantity: clamped};
      }),
    );
  };

  const handleUpdateLinePrice = (rowKey: string, nextPrice: string) => {
    setError(null);
    setLines((prev) =>
      prev.map((l) => (l.rowKey === rowKey ? {...l, unitPrice: nextPrice} : l)),
    );
  };

  const handleRemoveLine = (rowKey: string) => {
    setError(null);
    setLines((prev) => prev.filter((l) => l.rowKey !== rowKey));
  };

  const qtyByItemId = useMemo(() => {
    const totals = new Map<string, number>();
    for (const line of lines) {
      totals.set(
        line.inventoryItemId,
        (totals.get(line.inventoryItemId) ?? 0) + line.quantity,
      );
    }
    return totals;
  }, [lines]);

  const stockErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    for (const line of lines) {
      const inv = inventoryById.get(line.inventoryItemId);
      if (!inv) {
        errs[line.rowKey] = 'Card no longer exists in inventory.';
        continue;
      }
      const totalRequested = qtyByItemId.get(line.inventoryItemId) ?? line.quantity;
      if (totalRequested > inv.quantity) {
        errs[line.rowKey] = `Only ${inv.quantity} available in stock.`;
      }
      const parsedPrice = Number.parseFloat(line.unitPrice);
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
        errs[line.rowKey] = 'Enter a valid non-negative unit price.';
      }
    }
    return errs;
  }, [lines, inventoryById, qtyByItemId]);

  const hasStockOrPriceError = Object.keys(stockErrors).length > 0;

  const subtotal = useMemo(() => {
    return lines.reduce((sum, l) => {
      const price = Number.parseFloat(l.unitPrice);
      if (!Number.isFinite(price) || price < 0) return sum;
      return sum + price * l.quantity;
    }, 0);
  }, [lines]);

  const parsedShipping = useMemo(() => {
    const val = Number.parseFloat(shippingCharged);
    return Number.isFinite(val) && val >= 0 ? val : 0;
  }, [shippingCharged]);

  const estimatedFees = useMemo(() => {
    if (platform === 'manual' || subtotal <= 0) return 0;
    return calculatePlatformFees(platform, subtotal, workspace.platformFeeConfigs)
      .estimatedFees;
  }, [platform, subtotal, workspace.platformFeeConfigs]);

  const grossTotal = subtotal + parsedShipping;
  const netOrderTotal = Math.max(0, grossTotal - estimatedFees);

  const needsSignature = subtotal > 250;
  const needsTracking = subtotal > 49.99 || requireTrackingOverride;

  const canSubmit = lines.length > 0 && !hasStockOrPriceError && !submitting;

  if (!open) {
    return null;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setSubmitting(true);
    try {
      const isoDate = orderDate
        ? new Date(`${orderDate}T12:00:00`).toISOString()
        : new Date().toISOString();
      await onSubmit({
        platform,
        externalOrderId: orderNumber.trim() || undefined,
        orderedAt: isoDate,
        status,
        buyerName: buyerName.trim() || (platform === 'manual' ? 'Walk-In Collector' : 'Online Buyer'),
        buyerEmail: buyerEmail.trim() || undefined,
        notes: notes.trim() || undefined,
        trackingNumber: trackingNumber.trim() || undefined,
        shippingAmount: parsedShipping,
        items: lines.map((l) => ({
          inventoryItemId: l.inventoryItemId,
          quantity: l.quantity,
          unitPrice: Math.max(0, Number.parseFloat(l.unitPrice) || 0),
        })),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order could not be recorded.');
    } finally {
      setSubmitting(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4 overscroll-contain-strict"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-order-modal-title"
      data-text-entry-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2
              id="record-order-modal-title"
              className="text-base font-semibold text-slate-900"
            >
              Record Order
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Log a multi-item sale or test order. Inventory counts and connected channel quantities update automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Record Order modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <form
          id="record-order-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="flex-1 overflow-y-auto px-6 py-5 space-y-6"
        >
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* Section 1: Line Items */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Line Items
              </h3>
              <span className="text-xs text-slate-500 tabular-nums">
                {lines.reduce((s, l) => s + l.quantity, 0)} card(s) selected
              </span>
            </div>

            {/* Searchable Card Selector */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={cardQuery}
                onFocus={() => setDropdownOpen(true)}
                onClick={() => setDropdownOpen(true)}
                onChange={(e) => {
                  setCardQuery(e.target.value);
                  setDropdownOpen(true);
                }}
                placeholder="Search inventory by card name, SKU, set, or shelf slot..."
                aria-label="Search cards to add to order"
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
              />
              {dropdownOpen && (
                <div className="absolute z-20 mt-1.5 max-h-60 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg divide-y divide-slate-100">
                  {filteredCards.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-slate-500">
                      No in-stock cards match &ldquo;{cardQuery}&rdquo;.
                    </div>
                  ) : (
                    filteredCards.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleAddCard(item)}
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-emerald-50/50 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-900">
                            {item.title}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                            <span>{item.location_slot || 'No Slot'}</span>
                            <span>·</span>
                            <span>{item.condition}</span>
                            <span>·</span>
                            <span className="font-medium text-emerald-700">
                              Qty {item.quantity} avail
                            </span>
                          </div>
                        </div>
                        <div className="shrink-0 text-xs font-semibold text-slate-900 tabular-nums">
                          {formatMoneyOrDash(item.list_price, currencyCtx.baseCurrency)}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {lines.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-500">
                Search above to add one or more cards to this order.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {lines.map((line) => {
                  const inv = inventoryById.get(line.inventoryItemId);
                  const lineErr = stockErrors[line.rowKey];
                  const maxQty = inv?.quantity ?? 1;
                  const unitPriceNum = Number.parseFloat(line.unitPrice) || 0;
                  const lineTotal = unitPriceNum * line.quantity;

                  return (
                    <div key={line.rowKey} className="px-3.5 py-3 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-slate-900">
                            {inv?.title ?? 'Unknown Card'}
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {inv?.location_slot || 'No Slot'} · {inv?.condition} ·{' '}
                            <span className="font-medium text-slate-700">
                              {maxQty} in stock
                            </span>
                          </div>
                        </div>

                        {/* Stepper */}
                        <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50">
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateLineQty(line.rowKey, line.quantity - 1)
                            }
                            disabled={line.quantity <= 1}
                            aria-label="Decrease quantity"
                            className="p-1.5 text-slate-600 hover:text-slate-900 disabled:opacity-40"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={maxQty}
                            value={line.quantity}
                            onChange={(e) =>
                              handleUpdateLineQty(
                                line.rowKey,
                                Number.parseInt(e.target.value, 10) || 1,
                              )
                            }
                            aria-label={`Quantity for ${inv?.title ?? 'card'}`}
                            className="w-11 bg-transparent text-center text-xs font-semibold tabular-nums text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 rounded"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateLineQty(line.rowKey, line.quantity + 1)
                            }
                            disabled={line.quantity >= maxQty}
                            aria-label="Increase quantity"
                            className="p-1.5 text-slate-600 hover:text-slate-900 disabled:opacity-40"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {/* Editable Unit Price */}
                        <div className="flex items-center gap-1">
                          <span className="text-xs text-slate-400">$</span>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={line.unitPrice}
                            onChange={(e) =>
                              handleUpdateLinePrice(line.rowKey, e.target.value)
                            }
                            aria-label={`Unit price for ${inv?.title ?? 'card'}`}
                            className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-xs font-medium tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                          />
                        </div>

                        <div className="w-20 text-right text-xs font-semibold tabular-nums text-slate-900">
                          {formatMoneyOrDash(lineTotal, currencyCtx.baseCurrency)}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveLine(line.rowKey)}
                          aria-label={`Remove ${inv?.title ?? 'card'}`}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {lineErr && (
                        <p className="text-[11px] font-medium text-red-600">
                          {lineErr}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Two-column layout: Details + Summary */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-5">
              {/* Order & Channel Details */}
              <section className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Order &amp; Channel Details
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Sales Channel
                    </label>
                    <select
                      value={platform}
                      onChange={(e) => setPlatform(e.target.value as OrderPlatform)}
                      aria-label="Sales channel"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      {CHANNEL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Fulfillment Status
                    </label>
                    <select
                      value={status}
                      onChange={(e) =>
                        setStatus(
                          e.target.value as 'pending' | 'paid' | 'shipped',
                        )
                      }
                      aria-label="Fulfillment status"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Order # <span className="text-slate-400 font-normal">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={orderNumber}
                      onChange={(e) => setOrderNumber(e.target.value)}
                      placeholder="Auto-generated if blank"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Order Date
                    </label>
                    <input
                      type="date"
                      value={orderDate}
                      onChange={(e) => setOrderDate(e.target.value)}
                      aria-label="Order date"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>
              </section>

              {/* Buyer & Shipping */}
              <section className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Buyer &amp; Shipping
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Buyer Name / Handle
                    </label>
                    <input
                      type="text"
                      value={buyerName}
                      onChange={(e) => setBuyerName(e.target.value)}
                      placeholder="Walk-In / Online Collector"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Buyer Email <span className="text-slate-400 font-normal">(optional)</span>
                    </label>
                    <input
                      type="email"
                      value={buyerEmail}
                      onChange={(e) => setBuyerEmail(e.target.value)}
                      placeholder="collector@example.com"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Tracking # <span className="text-slate-400 font-normal">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={trackingNumber}
                      onChange={(e) => setTrackingNumber(e.target.value)}
                      placeholder="9400..."
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Shipping Charged
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={shippingCharged}
                      onChange={(e) => setShippingCharged(e.target.value)}
                      aria-label="Shipping charged"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Order Notes <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Packaging instructions, counter note, etc."
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={needsTracking}
                      disabled={subtotal > 49.99}
                      onChange={(e) => setRequireTrackingOverride(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                    />
                    <span className="font-medium">Require tracking</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {needsSignature ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                        <AlertTriangle className="h-3 w-3" />
                        Signature required (&gt;$250)
                      </span>
                    ) : needsTracking ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                        <AlertTriangle className="h-3 w-3" />
                        Tracking required (&gt;$49.99)
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-500">
                        Auto-flags &gt;$49.99 tracking &amp; &gt;$250 signature
                      </span>
                    )}
                  </div>
                </div>
              </section>
            </div>

            {/* Order Summary Box */}
            <aside className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 h-fit space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Order Summary
              </h3>
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between text-slate-600">
                  <dt>Subtotal</dt>
                  <dd className="font-medium tabular-nums text-slate-900">
                    {formatMoneyOrDash(subtotal, currencyCtx.baseCurrency)}
                  </dd>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <dt>Shipping Charged</dt>
                  <dd className="font-medium tabular-nums text-slate-900">
                    {formatMoneyOrDash(parsedShipping, currencyCtx.baseCurrency)}
                  </dd>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <dt>Est. Platform Fees</dt>
                  <dd className="font-medium tabular-nums text-slate-700">
                    −{formatMoneyOrDash(estimatedFees, currencyCtx.baseCurrency)}
                  </dd>
                </div>
                <div className="border-t border-slate-200 pt-2.5 flex items-center justify-between">
                  <dt className="text-sm font-semibold text-slate-900">
                    Net Order Total
                  </dt>
                  <dd className="text-base font-bold tabular-nums text-emerald-700">
                    {formatMoneyOrDash(netOrderTotal, currencyCtx.baseCurrency)}
                  </dd>
                </div>
              </dl>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Gross order total recorded:{' '}
                <span className="font-semibold tabular-nums text-slate-700">
                  {formatMoneyOrDash(grossTotal, currencyCtx.baseCurrency)}
                </span>
              </p>
            </aside>
          </div>
        </form>

        {/* Sticky Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 bg-white px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="record-order-form"
            disabled={!canSubmit}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 motion-safe:transition-colors"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span>{submitting ? 'Recording...' : 'Record Order'}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}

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
import {Badge} from '@/src/components/ui/Badge';
import {Button} from '@/src/components/ui/Button';
import {Checkbox} from '@/src/components/ui/BooleanControls';
import {Field, Input, Select} from '@/src/components/ui/FormControls';
import {getOrgCurrencyContext, formatMoneyOrDash} from '@/src/lib/currency';
import {calculatePlatformFees} from '@/src/lib/formatters';
import type {
  InventoryItem,
  Order,
  OrderPlatform,
  TenantWorkspace,
} from '@/src/types/domain';

const LEGACY_DIALOG_STACK: string[] = [];
let LEGACY_DIALOG_OVERFLOW: string | null = null;
let LEGACY_DIALOG_SEQ = 0;

function useLegacyDialog(
  open: boolean,
  dialogRef: {current: HTMLElement | null},
  onClose: () => void,
  canClose = true,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const canCloseRef = useRef(canClose);
  canCloseRef.current = canClose;
  const idRef = useRef('');
  if (!idRef.current) idRef.current = `legacy-dialog-${++LEGACY_DIALOG_SEQ}`;

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const previousFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const id = idRef.current;
    if (typeof document !== 'undefined') {
      if (LEGACY_DIALOG_STACK.length === 0) {
        LEGACY_DIALOG_OVERFLOW = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
      }
      LEGACY_DIALOG_STACK.push(id);
    }
    const getFocusable = () => {
      if (!dialog) return [] as HTMLElement[];
      return Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true');
    };
    const timer = window.setTimeout(() => {
      if (!dialog) return;
      const focusables = getFocusable();
      (focusables[0] ?? dialog).focus({preventScroll: true});
    }, 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (LEGACY_DIALOG_STACK[LEGACY_DIALOG_STACK.length - 1] !== id) return;
      if (event.key === 'Escape') {
        if (!canCloseRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusables = getFocusable();
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus({preventScroll: true});
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus({preventScroll: true});
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus({preventScroll: true});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      const index = LEGACY_DIALOG_STACK.lastIndexOf(id);
      if (index >= 0) LEGACY_DIALOG_STACK.splice(index, 1);
      if (LEGACY_DIALOG_STACK.length === 0 && typeof document !== 'undefined') {
        document.body.style.overflow = LEGACY_DIALOG_OVERFLOW ?? '';
        LEGACY_DIALOG_OVERFLOW = null;
      }
      previousFocus?.focus({preventScroll: true});
    };
  }, [open, dialogRef]);
}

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
  useLegacyDialog(open, dialogRef, onClose, !submitting);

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
        tabIndex={-1}
        className="flex max-h-[100dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl sm:max-h-[calc(100dvh-2rem)] sm:rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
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
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close Record Order modal"
            icon={<X className="h-5 w-5" />}
          />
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
              <Input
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
                className="pl-9 placeholder:text-slate-400"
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
                            inputMode="decimal"
                            min={0}
                            step="0.01"
                            value={line.unitPrice}
                            onChange={(e) =>
                              handleUpdateLinePrice(line.rowKey, e.target.value)
                            }
                            aria-label={`Unit price for ${inv?.title ?? 'card'}`}
                            className="w-24 min-w-[88px] rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right text-base font-medium tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none sm:text-sm"
                          />
                        </div>

                        <div className="w-24 text-right text-xs font-semibold tabular-nums text-slate-900">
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
                  <Field label="Sales Channel">
                    <Select
                      value={platform}
                      onChange={(e) => setPlatform(e.target.value as OrderPlatform)}
                      aria-label="Sales channel"
                      className="mt-1"
                    >
                      {CHANNEL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Fulfillment Status">
                    <Select
                      value={status}
                      onChange={(e) =>
                        setStatus(
                          e.target.value as 'pending' | 'paid' | 'shipped',
                        )
                      }
                      aria-label="Fulfillment status"
                      className="mt-1"
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={<>Order # <span className="font-normal text-slate-400">(optional)</span></>}>
                    <Input
                      type="text"
                      numeric
                      value={orderNumber}
                      onChange={(e) => setOrderNumber(e.target.value)}
                      placeholder="Auto-generated if blank"
                      className="mt-1 placeholder:text-slate-400"
                    />
                  </Field>
                  <Field label="Order Date">
                    <Input
                      type="date"
                      numeric
                      value={orderDate}
                      onChange={(e) => setOrderDate(e.target.value)}
                      aria-label="Order date"
                      className="mt-1"
                    />
                  </Field>
                </div>
              </section>

              {/* Buyer & Shipping */}
              <section className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Buyer &amp; Shipping
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Buyer Name / Handle">
                    <Input
                      type="text"
                      value={buyerName}
                      onChange={(e) => setBuyerName(e.target.value)}
                      placeholder="Walk-In / Online Collector"
                      className="mt-1 placeholder:text-slate-400"
                    />
                  </Field>
                  <Field label={<>Buyer Email <span className="font-normal text-slate-400">(optional)</span></>}>
                    <Input
                      type="email"
                      value={buyerEmail}
                      onChange={(e) => setBuyerEmail(e.target.value)}
                      placeholder="collector@example.com"
                      className="mt-1 placeholder:text-slate-400"
                    />
                  </Field>
                  <Field label={<>Tracking # <span className="font-normal text-slate-400">(optional)</span></>}>
                    <Input
                      type="text"
                      numeric
                      value={trackingNumber}
                      onChange={(e) => setTrackingNumber(e.target.value)}
                      placeholder="9400..."
                      className="mt-1 placeholder:text-slate-400"
                    />
                  </Field>
                  <Field label="Shipping Charged">
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      numeric
                      value={shippingCharged}
                      onChange={(e) => setShippingCharged(e.target.value)}
                      aria-label="Shipping charged"
                      className="mt-1"
                    />
                  </Field>
                </div>

                <Field label={<>Order Notes <span className="font-normal text-slate-400">(optional)</span></>}>
                  <Input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Packaging instructions, counter note, etc."
                    className="mt-1 placeholder:text-slate-400"
                  />
                </Field>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                  <Checkbox
                    checked={needsTracking}
                    disabled={subtotal > 49.99}
                    onChange={(e) => setRequireTrackingOverride(e.target.checked)}
                    label={<span className="font-medium">Require tracking</span>}
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    {needsSignature ? (
                      <Badge variant="danger" className="px-2">
                        <AlertTriangle className="h-3 w-3" />
                        Signature required (&gt;$250)
                      </Badge>
                    ) : needsTracking ? (
                      <Badge variant="warning" className="px-2">
                        <AlertTriangle className="h-3 w-3" />
                        Tracking required (&gt;$49.99)
                      </Badge>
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
        <div className="shrink-0 flex items-center justify-end gap-2.5 border-t border-slate-200 bg-white px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="record-order-form"
            loading={submitting}
            disabled={!canSubmit}
            icon={<ShoppingBag className="h-3.5 w-3.5" />}
          >
            <span>{submitting ? 'Recording...' : 'Record Order'}</span>
          </Button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}

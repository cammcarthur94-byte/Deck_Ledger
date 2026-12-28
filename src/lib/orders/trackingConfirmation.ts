import type {Order} from '@/src/types/domain';

export const OPEN_FULFILLMENT_STATUSES = new Set<Order['status']>([
  'pending',
  'paid',
  'imported',
  'picked',
  'packed',
  'tracking_exported',
  'needs_attention',
]);

/**
 * Generates a short, human-readable batch ID for Tracking CSV exports
 * (e.g., `TRK-20261228-0915`).
 */
export function generateTrackingExportBatchId(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`;
  const timePart = `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  return `TRK-${datePart}-${timePart}`;
}

/**
 * Returns orders over $49.99 (Value of Products) that are missing a tracking number.
 */
export function getOrdersMissingHighValueTracking(orders: Order[]): Order[] {
  return orders.filter((o) => {
    const tracking = o.tracking_number?.trim() ?? '';
    const value = o.value_of_products ?? o.subtotal;
    return !tracking && value > 49.99;
  });
}

/**
 * Transitions exported orders to `tracking_exported`, stamps `tracking_exported_at`,
 * and attaches `tracking_export_batch_id`. Never marks orders `confirmed_shipped`.
 */
export function transitionOrdersOnTrackingExport(
  orders: Order[],
  exportedOrderIds: Iterable<string>,
  batchId: string,
  nowIso: string = new Date().toISOString(),
): Order[] {
  const idSet = new Set(exportedOrderIds);
  return orders.map((order) => {
    if (!idSet.has(order.id)) return order;
    return {
      ...order,
      status: 'tracking_exported',
      tracking_exported_at: nowIso,
      tracking_export_batch_id: batchId,
      fulfillment_note: order.status === 'needs_attention' ? null : (order.fulfillment_note ?? null),
      updated_at: nowIso,
    };
  });
}

/**
 * Confirms selected orders as `confirmed_shipped` and stamps `confirmed_shipped_at`.
 */
export function confirmOrdersShipped(
  orders: Order[],
  targetOrderIds: Iterable<string>,
  nowIso: string = new Date().toISOString(),
): Order[] {
  const idSet = new Set(targetOrderIds);
  return orders.map((order) => {
    if (!idSet.has(order.id)) return order;
    return {
      ...order,
      status: 'confirmed_shipped',
      confirmed_shipped_at: nowIso,
      fulfillment_note: null,
      updated_at: nowIso,
    };
  });
}

/**
 * Flags failed upload rows as `needs_attention` with an optional plain-English `fulfillment_note`.
 */
export function flagOrdersNeedsAttention(
  orders: Order[],
  targetOrderIds: Iterable<string>,
  note?: string,
  nowIso: string = new Date().toISOString(),
): Order[] {
  const idSet = new Set(targetOrderIds);
  const trimmedNote = note?.trim() || 'Tracking CSV upload reported rejected row(s).';
  return orders.map((order) => {
    if (!idSet.has(order.id)) return order;
    return {
      ...order,
      status: 'needs_attention',
      fulfillment_note: trimmedNote,
      updated_at: nowIso,
    };
  });
}

/**
 * Undo helper: moves accidentally confirmed rows back to `tracking_exported`.
 */
export function revertOrdersToTrackingExported(
  orders: Order[],
  targetOrderIds: Iterable<string>,
  nowIso: string = new Date().toISOString(),
): Order[] {
  const idSet = new Set(targetOrderIds);
  return orders.map((order) => {
    if (!idSet.has(order.id)) return order;
    return {
      ...order,
      status: 'tracking_exported',
      confirmed_shipped_at: null,
      updated_at: nowIso,
    };
  });
}

/**
 * True when an order is still open / needs tracking upload confirmation.
 */
export function isOrderNeedsUploadOrOpen(order: Pick<Order, 'status'>): boolean {
  return OPEN_FULFILLMENT_STATUSES.has(order.status);
}

/**
 * Sorts orders oldest first by `ordered_at` so open/unconfirmed orders are never forgotten.
 */
export function sortOrdersOldestFirst(orders: Order[]): Order[] {
  return [...orders].sort(
    (a, b) => new Date(a.ordered_at).getTime() - new Date(b.ordered_at).getTime(),
  );
}

/**
 * Groups `tracking_exported` orders by `tracking_export_batch_id` for one-click batch confirmation.
 */
export function getTrackingExportBatches(
  orders: Order[],
): Array<{batchId: string; orders: Order[]; exportedAt: string | null}> {
  const map = new Map<string, Order[]>();
  for (const order of orders) {
    if (order.status !== 'tracking_exported') continue;
    const key = order.tracking_export_batch_id?.trim() || 'UNBATCHED';
    const list = map.get(key) ?? [];
    list.push(order);
    map.set(key, list);
  }
  return Array.from(map.entries()).map(([batchId, batchOrders]) => ({
    batchId,
    orders: batchOrders,
    exportedAt: batchOrders[0]?.tracking_exported_at ?? null,
  }));
}

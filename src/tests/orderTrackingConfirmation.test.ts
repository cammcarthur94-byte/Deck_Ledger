import {describe, expect, it} from 'vitest';
import {exportTcgplayerTrackingCsv} from '@/src/lib/marketplaces/tcgplayerCsvSync';
import {
  confirmOrdersShipped,
  flagOrdersNeedsAttention,
  getTrackingExportBatches,
  isOrderNeedsUploadOrOpen,
  revertOrdersToTrackingExported,
  sortOrdersOldestFirst,
  transitionOrdersOnTrackingExport,
} from '@/src/lib/orders/trackingConfirmation';
import type {Order} from '@/src/types/domain';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-1',
    org_id: 'org-1',
    platform: 'tcgplayer',
    external_order_id: 'TCG-1001',
    buyer_name: 'Alice',
    status: 'packed',
    subtotal: 25,
    shipping_amount: 1.25,
    fee_amount: 3.1,
    total_amount: 26.25,
    ordered_at: '2026-12-27T10:00:00Z',
    created_at: '2026-12-27T10:00:00Z',
    updated_at: '2026-12-27T10:00:00Z',
    ...overrides,
  };
}

describe('Tracking Exported -> Confirmed Shipped fulfillment flow', () => {
  it('exportTcgplayerTrackingCsv warns on >$49.99 missing tracking and transitions orders to tracking_exported (never confirmed_shipped)', () => {
    const orders: Order[] = [
      makeOrder({id: 'ord-1', external_order_id: 'TCG-1001', subtotal: 65, value_of_products: 65, tracking_number: null}),
      makeOrder({id: 'ord-2', external_order_id: 'TCG-1002', subtotal: 12, value_of_products: 12, tracking_number: '9400111'}),
    ];

    const csvRes = exportTcgplayerTrackingCsv(orders, {batchId: 'TRK-20261228-091500'});
    expect(csvRes.trackingExportBatchId).toBe('TRK-20261228-091500');
    expect(csvRes.untrackedOver50Warnings).toHaveLength(1);
    expect(csvRes.untrackedOver50Warnings[0]?.orderNumber).toBe('TCG-1001');

    const exported = transitionOrdersOnTrackingExport(
      orders,
      ['ord-1', 'ord-2'],
      csvRes.trackingExportBatchId,
      '2026-12-28T09:15:00Z',
    );
    expect(exported.every((o) => o.status === 'tracking_exported')).toBe(true);
    expect(exported.every((o) => o.tracking_export_batch_id === 'TRK-20261228-091500')).toBe(true);
    expect(exported.every((o) => o.tracking_exported_at === '2026-12-28T09:15:00Z')).toBe(true);
    expect(exported.some((o) => o.status === 'confirmed_shipped')).toBe(false);

    const batches = getTrackingExportBatches(exported);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.batchId).toBe('TRK-20261228-091500');
  });

  it('confirmOrdersShipped stamps confirmed_shipped_at and revertOrdersToTrackingExported undoes cleanly', () => {
    const exported = transitionOrdersOnTrackingExport(
      [makeOrder({id: 'ord-1'}), makeOrder({id: 'ord-2'})],
      ['ord-1', 'ord-2'],
      'TRK-BATCH-1',
      '2026-12-28T09:15:00Z',
    );
    const confirmed = confirmOrdersShipped(exported, ['ord-1'], '2026-12-28T09:20:00Z');
    expect(confirmed[0]?.status).toBe('confirmed_shipped');
    expect(confirmed[0]?.confirmed_shipped_at).toBe('2026-12-28T09:20:00Z');
    expect(confirmed[1]?.status).toBe('tracking_exported');

    const reverted = revertOrdersToTrackingExported(confirmed, ['ord-1'], '2026-12-28T09:21:00Z');
    expect(reverted[0]?.status).toBe('tracking_exported');
    expect(reverted[0]?.confirmed_shipped_at).toBeNull();
  });

  it('flagOrdersNeedsAttention preserves note and Needs Upload / Open sorts oldest first', () => {
    const orders: Order[] = [
      makeOrder({id: 'ord-new', status: 'tracking_exported', ordered_at: '2026-12-28T08:00:00Z'}),
      makeOrder({id: 'ord-old', status: 'imported', ordered_at: '2026-12-25T08:00:00Z'}),
      makeOrder({id: 'ord-done', status: 'confirmed_shipped', ordered_at: '2026-12-24T08:00:00Z'}),
    ];
    const flagged = flagOrdersNeedsAttention(orders, ['ord-new'], 'Invalid carrier code');
    expect(flagged[0]?.status).toBe('needs_attention');
    expect(flagged[0]?.fulfillment_note).toBe('Invalid carrier code');

    const openOrders = sortOrdersOldestFirst(flagged.filter(isOrderNeedsUploadOrOpen));
    expect(openOrders.map((o) => o.id)).toEqual(['ord-old', 'ord-new']);
  });
});

import {describe, expect, it} from 'vitest';
import {
  assignNextChaosSlot,
  autoSpacePickSequences,
  computeDaysInStock,
  formatInternalCopySku,
  isLowValueBulkItem,
  resequenceItemsToBatch,
  sortLocationsByPickSequence,
} from '@/src/lib/locations/chaosInventory';
import {buildPickListRows} from '@/src/lib/orders/pickList';
import type {InventoryItem, Order, OrderItem, StorageLocation} from '@/src/types/domain';

function makeLocation(overrides: Partial<StorageLocation>): StorageLocation {
  const now = '2026-12-29T00:00:00.000Z';
  return {
    id: 'loc-1',
    org_id: 'org-1',
    name: 'BATCH-014',
    prefix: 'B014',
    zone: 'pick_face',
    pick_sequence: 1000,
    slot_capacity: 120,
    current_slot_count: 0,
    max_capacity: 120,
    last_sequence_num: 0,
    next_prefix: null,
    is_active: true,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeInventoryItem(overrides: Partial<InventoryItem>): InventoryItem {
  const now = '2026-12-29T00:00:00.000Z';
  return {
    id: 'inv-1',
    org_id: 'org-1',
    sku: 'MEW-001-A',
    internal_sku: null,
    slot_position: null,
    category: 'Pokémon',
    title: 'Charizard ex',
    set_name: '151',
    card_number: '006/165',
    condition: 'NM',
    finish: 'holo',
    language: 'EN',
    grading_company: null,
    grade_value: null,
    quantity: 1,
    is_bulk: false,
    cost_basis: 1,
    market_price: 25,
    list_price: 25,
    location_id: 'loc-1',
    location_slot: 'B014-001',
    image_url: null,
    status: 'in_stock',
    notes: '',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

describe('Chaos Inventory Workflow', () => {
  it('sorts locations by pick_sequence ASC and auto-spaces by 10s starting at 1000', () => {
    const locs = [
      makeLocation({id: 'l3', name: 'Rack C', pick_sequence: 1025}),
      makeLocation({id: 'l1', name: 'Rack A', pick_sequence: 1000}),
      makeLocation({id: 'l2', name: 'Rack B', pick_sequence: 1015}),
    ];

    const sorted = sortLocationsByPickSequence(locs);
    expect(sorted.map((l) => l.id)).toEqual(['l1', 'l2', 'l3']);

    const spaced = autoSpacePickSequences(locs, 10, 1000);
    expect(spaced.map((l) => [l.id, l.pick_sequence])).toEqual([
      ['l1', 1000],
      ['l2', 1010],
      ['l3', 1020],
    ]);
  });

  it('assigns sequential slot_position + internal_sku and auto-rolls when slot_capacity is reached', () => {
    expect(formatInternalCopySku('B014', 1)).toBe('DL-B014-001');

    const batch14 = makeLocation({
      id: 'loc-14',
      name: 'BATCH-014',
      prefix: 'B014',
      pick_sequence: 1000,
      slot_capacity: 120,
      current_slot_count: 119,
      max_capacity: 120,
    });

    // Slot 120 fits in BATCH-014
    const fit = assignNextChaosSlot({
      targetLocation: batch14,
      allLocations: [batch14],
    });
    expect(fit.location.id).toBe('loc-14');
    expect(fit.slotPosition).toBe(120);
    expect(fit.internalSku).toBe('DL-B014-120');
    expect(fit.needsNewBatchPrompt).toBe(false);

    // At 120/120 with no other open batch -> prompts to create BATCH-015 (+10 seq)
    const fullBatch14 = {...batch14, current_slot_count: 120};
    const promptNext = assignNextChaosSlot({
      targetLocation: fullBatch14,
      allLocations: [fullBatch14],
    });
    expect(promptNext.needsNewBatchPrompt).toBe(true);
    expect(promptNext.suggestedNextBatch).toEqual({
      nextName: 'BATCH-015',
      nextPrefix: 'B015',
      nextPickSequence: 1010,
    });

    // When BATCH-015 exists with room -> auto-rolls immediately
    const batch15 = makeLocation({
      id: 'loc-15',
      name: 'BATCH-015',
      prefix: 'B015',
      pick_sequence: 1010,
      slot_capacity: 120,
      current_slot_count: 0,
      max_capacity: 120,
    });
    const rolled = assignNextChaosSlot({
      targetLocation: fullBatch14,
      allLocations: [fullBatch14, batch15],
    });
    expect(rolled.rolledOverFromId).toBe('loc-14');
    expect(rolled.location.id).toBe('loc-15');
    expect(rolled.slotPosition).toBe(1);
    expect(rolled.internalSku).toBe('DL-B015-001');
  });

  it('sorts pull sheets by Walk Order (pick_face before overstock, pick_sequence, slot_position) vs Alphabetical', () => {
    const overstockLoc = makeLocation({
      id: 'loc-over',
      name: 'Overstock Bin 1',
      prefix: 'OVR1',
      zone: 'overstock',
      pick_sequence: 500,
    });
    const pickFaceLoc = makeLocation({
      id: 'loc-pick',
      name: 'Aisle 1',
      prefix: 'A1',
      zone: 'pick_face',
      pick_sequence: 1010,
    });

    const invZ = makeInventoryItem({
      id: 'inv-z',
      sku: 'SKU-Z',
      internal_sku: 'DL-A1-002',
      slot_position: 2,
      title: 'Zubat',
      location_id: 'loc-pick',
      location_slot: 'A1-002',
    });
    const invA = makeInventoryItem({
      id: 'inv-a',
      sku: 'SKU-A',
      internal_sku: 'DL-A1-001',
      slot_position: 1,
      title: 'Abra',
      location_id: 'loc-pick',
      location_slot: 'A1-001',
    });
    const invOvr = makeInventoryItem({
      id: 'inv-ovr',
      sku: 'SKU-OVR',
      internal_sku: 'DL-OVR1-001',
      slot_position: 1,
      title: 'Blastoise',
      location_id: 'loc-over',
      location_slot: 'OVR1-001',
    });

    const orders: Order[] = [
      {
        id: 'ord-1',
        org_id: 'org-1',
        platform: 'ebay',
        external_order_id: 'ORD-100',
        buyer_name: 'Ash',
        status: 'paid',
        subtotal: 30,
        shipping_amount: 0,
        fee_amount: 3,
        total_amount: 30,
        ordered_at: '2026-12-29T00:00:00.000Z',
        created_at: '2026-12-29T00:00:00.000Z',
        updated_at: '2026-12-29T00:00:00.000Z',
      },
    ];

    const orderItems: OrderItem[] = [
      {
        id: 'oi-1',
        org_id: 'org-1',
        order_id: 'ord-1',
        inventory_item_id: 'inv-ovr',
        sku: 'SKU-OVR',
        title: 'Blastoise',
        quantity: 1,
        unit_price: 10,
        created_at: '2026-12-29T00:00:00.000Z',
      },
      {
        id: 'oi-2',
        org_id: 'org-1',
        order_id: 'ord-1',
        inventory_item_id: 'inv-z',
        sku: 'SKU-Z',
        title: 'Zubat',
        quantity: 1,
        unit_price: 5,
        created_at: '2026-12-29T00:00:00.000Z',
      },
      {
        id: 'oi-3',
        org_id: 'org-1',
        order_id: 'ord-1',
        inventory_item_id: 'inv-a',
        sku: 'SKU-A',
        title: 'Abra',
        quantity: 1,
        unit_price: 5,
        created_at: '2026-12-29T00:00:00.000Z',
      },
    ];

    const walkOrder = buildPickListRows({
      orders,
      orderItems,
      inventoryItems: [invZ, invA, invOvr],
      storageLocations: [overstockLoc, pickFaceLoc],
      sortMode: 'by_location',
    });
    expect(walkOrder.map((r) => r.title)).toEqual(['Abra', 'Zubat', 'Blastoise']);

    const alphaOrder = buildPickListRows({
      orders,
      orderItems,
      inventoryItems: [invZ, invA, invOvr],
      storageLocations: [overstockLoc, pickFaceLoc],
      sortMode: 'alphabetical',
    });
    expect(alphaOrder.map((r) => r.title)).toEqual(['Abra', 'Blastoise', 'Zubat']);
  });

  it('computes days_in_stock and identifies 90+ days and <$1 low-value bulk items', () => {
    const nowMs = Date.parse('2026-12-29T00:00:00.000Z');
    const oldItem = makeInventoryItem({
      created_at: '2026-09-20T00:00:00.000Z', // 100 days ago
      list_price: 0.45,
      market_price: 0.45,
    });
    const freshItem = makeInventoryItem({
      created_at: '2026-12-20T00:00:00.000Z', // 9 days ago
      list_price: 4.5,
      market_price: 4.5,
    });

    expect(computeDaysInStock(oldItem.created_at, nowMs)).toBe(100);
    expect(computeDaysInStock(freshItem.created_at, nowMs)).toBe(9);
    expect(isLowValueBulkItem(oldItem, 1)).toBe(true);
    expect(isLowValueBulkItem(freshItem, 1)).toBe(false);
  });

  it('resequences selected items into a target batch with sequential slot_position and internal_sku', () => {
    const targetBatch = makeLocation({
      id: 'loc-b15',
      name: 'BATCH-015',
      prefix: 'B015',
      current_slot_count: 10,
      last_sequence_num: 10,
      slot_capacity: 120,
      max_capacity: 120,
    });
    const item1 = makeInventoryItem({id: 'i-1', internal_sku: 'DL-B014-001', slot_position: 1});
    const item2 = makeInventoryItem({id: 'i-2', internal_sku: 'DL-B014-002', slot_position: 2});

    const {updatedItems, updatedLocation} = resequenceItemsToBatch({
      items: [item1, item2],
      targetLocation: targetBatch,
    });

    expect(updatedItems.map((i) => [i.id, i.slot_position, i.location_slot, i.internal_sku])).toEqual([
      ['i-1', 11, 'B015-011', 'DL-B015-011'],
      ['i-2', 12, 'B015-012', 'DL-B015-012'],
    ]);
    expect(updatedLocation.current_slot_count).toBe(12);
    expect(updatedLocation.last_sequence_num).toBe(12);
  });
});

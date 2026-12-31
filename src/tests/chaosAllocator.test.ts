import {describe, expect, it} from 'vitest';
import {
  advanceChaosStreamPosition,
  allocateChaosSlot,
  compareChaosLocations,
  formatChaosCode,
  incrementBoxLabel,
  resolveChaosStreamForCard,
} from '@/src/lib/locations/chaosAllocator';
import {buildPickListRows} from '@/src/lib/orders/pickList';
import type {
  ChaosStream,
  InventoryItem,
  Order,
  OrderItem,
  StorageLocation,
} from '@/src/types/domain';

function makeStream(overrides: Partial<ChaosStream>): ChaosStream {
  const now = '2026-12-30T00:00:00.000Z';
  return {
    id: 'stream-1',
    org_id: 'org-1',
    prefix: 'MTG',
    name: 'Magic Singles',
    current_box_number: 63,
    current_bin_number: 31,
    bin_padding: 4,
    max_cards_per_bin: 50,
    max_bins_per_box: null,
    routing_rules: {},
    priority: 10,
    is_active: true,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

describe('Chaos Allocator & Rollover Engine', () => {
  it('1. formats chaos codes with configurable bin padding (MTG-63-0031 and MTG-63-031)', () => {
    expect(formatChaosCode('MTG', 63, 31, 4)).toBe('MTG-63-0031');
    expect(formatChaosCode('mtg', 63, 31, 3)).toBe('MTG-63-031');
    expect(formatChaosCode('YGO', 63, 10, 4)).toBe('YGO-63-0010');
  });

  it('2. keeps the 50th card in MTG-63-0031 and rolls over the 51st card to MTG-63-0032', () => {
    const stream = makeStream({
      current_box_number: 63,
      current_bin_number: 31,
      max_cards_per_bin: 50,
    });

    // Allocate 49 cards first
    const firstBatch = allocateChaosSlot({
      stream,
      locations: [],
      incomingQty: 49,
    });
    expect(firstBatch.primarySlotCode).toBe('MTG-63-0031');
    expect(firstBatch.primaryBin.last_sequence_num).toBe(49);

    // 50th card stays in MTG-63-0031
    const fiftieth = allocateChaosSlot({
      stream: firstBatch.updatedStream,
      locations: firstBatch.upsertedBins,
      incomingQty: 1,
    });
    expect(fiftieth.primarySlotCode).toBe('MTG-63-0031');
    expect(fiftieth.primaryBin.last_sequence_num).toBe(50);
    expect(fiftieth.updatedStream.current_bin_number).toBe(31);

    // 51st card rolls over to MTG-63-0032 and closes MTG-63-0031
    const fiftyFirst = allocateChaosSlot({
      stream: fiftieth.updatedStream,
      locations: fiftieth.upsertedBins,
      incomingQty: 1,
    });
    expect(fiftyFirst.primarySlotCode).toBe('MTG-63-0032');
    expect(fiftyFirst.primaryBin.last_sequence_num).toBe(1);
    expect(fiftyFirst.updatedStream.current_box_number).toBe(63);
    expect(fiftyFirst.updatedStream.current_bin_number).toBe(32);

    const closedBin = fiftyFirst.upsertedBins.find((b) => b.prefix === 'MTG-63-0031');
    expect(closedBin?.is_closed).toBe(true);
  });

  it('3. rolls over to Box 64 Bin 0001 when max_bins_per_box is reached (MTG-63-0040 -> MTG-64-0001)', () => {
    const stream = makeStream({
      current_box_number: 63,
      current_bin_number: 40,
      max_cards_per_bin: 50,
      max_bins_per_box: 40,
    });

    const fullBin: StorageLocation = {
      id: 'bin-63-40',
      org_id: 'org-1',
      name: 'Magic Singles · MTG-63-0040',
      prefix: 'MTG-63-0040',
      zone: 'pick_face',
      stream_id: stream.id,
      box_number: 63,
      bin_number: 40,
      is_closed: false,
      max_capacity: 50,
      last_sequence_num: 50,
      next_prefix: null,
      is_active: true,
      created_at: '2026-12-30T00:00:00.000Z',
      updated_at: '2026-12-30T00:00:00.000Z',
    };

    const next = allocateChaosSlot({
      stream,
      locations: [fullBin],
      incomingQty: 1,
    });

    expect(next.primarySlotCode).toBe('MTG-64-0001');
    expect(next.updatedStream.current_box_number).toBe(64);
    expect(next.updatedStream.current_bin_number).toBe(1);
    expect(next.primaryBin.box_number).toBe(64);
    expect(next.primaryBin.bin_number).toBe(1);
  });

  it('4. routes MTG, Yu-Gi-Oh!, and unmatched cards to the right stream or Default fallback', () => {
    const mtgStream = makeStream({
      id: 's-mtg',
      prefix: 'MTG',
      priority: 10,
      routing_rules: {games: ['Magic: The Gathering']},
    });
    const ygoStream = makeStream({
      id: 's-ygo',
      prefix: 'YGO',
      priority: 20,
      routing_rules: {games: ['Yu-Gi-Oh!']},
    });
    const highValueStream = makeStream({
      id: 's-high',
      prefix: 'HIGH',
      priority: 5,
      routing_rules: {minMarket: 50},
    });
    const defaultStream = makeStream({
      id: 's-def',
      prefix: 'GEN',
      priority: 99,
      routing_rules: {isDefault: true},
    });

    const streams = [defaultStream, ygoStream, mtgStream, highValueStream];

    expect(
      resolveChaosStreamForCard(streams, {game: 'Magic: The Gathering', marketPrice: 12})?.prefix,
    ).toBe('MTG');
    expect(
      resolveChaosStreamForCard(streams, {game: 'Yu-Gi-Oh!', marketPrice: 5})?.prefix,
    ).toBe('YGO');
    expect(
      resolveChaosStreamForCard(streams, {game: 'Pokémon', marketPrice: 80})?.prefix,
    ).toBe('HIGH');
    expect(
      resolveChaosStreamForCard(streams, {game: 'Disney Lorcana', marketPrice: 4})?.prefix,
    ).toBe('GEN');
  });

  it('5. sorts pick lists in natural numeric walk order across boxes and bins', () => {
    const shuffled = ['MTG-63-0032', 'YGO-63-0010', 'MTG-63-0019', 'MTG-63-0031', 'MTG-63-0020'];
    const sorted = shuffled.slice().sort(compareChaosLocations);
    expect(sorted).toEqual([
      'MTG-63-0019',
      'MTG-63-0020',
      'MTG-63-0031',
      'MTG-63-0032',
      'YGO-63-0010',
    ]);

    const now = '2026-12-30T00:00:00.000Z';
    const orders: Order[] = [
      {
        id: 'ord-1',
        org_id: 'org-1',
        platform: 'ebay',
        external_order_id: '1001',
        buyer_name: 'Buyer',
        status: 'paid',
        currency: 'USD',
        subtotal: 50,
        shipping_amount: 0,
        fee_amount: 0,
        shipping_cost: 0,
        total_amount: 50,
        ordered_at: now,
        created_at: now,
        updated_at: now,
      },
    ];
    const items: InventoryItem[] = [
      {
        id: 'inv-b',
        org_id: 'org-1',
        sku: 'SKU-B',
        category: 'Magic: The Gathering',
        title: 'Card B',
        set_name: 'MH3',
        card_number: '2',
        condition: 'NM',
        finish: 'Regular',
        grading_company: null,
        grade_value: null,
        quantity: 1,
        is_bulk: false,
        cost_basis: 1,
        market_price: 5,
        list_price: 6,
        location_id: 'loc-b',
        location_slot: 'MTG-63-0032',
        image_url: null,
        status: 'listed',
        notes: '',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'inv-a',
        org_id: 'org-1',
        sku: 'SKU-A',
        category: 'Magic: The Gathering',
        title: 'Card A',
        set_name: 'MH3',
        card_number: '1',
        condition: 'NM',
        finish: 'Regular',
        grading_company: null,
        grade_value: null,
        quantity: 1,
        is_bulk: false,
        cost_basis: 1,
        market_price: 5,
        list_price: 6,
        location_id: 'loc-a',
        location_slot: 'MTG-63-0019',
        image_url: null,
        status: 'listed',
        notes: '',
        created_at: now,
        updated_at: now,
      },
    ];
    const orderItems: OrderItem[] = [
      {
        id: 'oi-1',
        org_id: 'org-1',
        order_id: 'ord-1',
        inventory_item_id: 'inv-b',
        sku: 'SKU-B',
        title: 'Card B',
        quantity: 1,
        unit_price: 6,
        created_at: now,
      },
      {
        id: 'oi-2',
        org_id: 'org-1',
        order_id: 'ord-1',
        inventory_item_id: 'inv-a',
        sku: 'SKU-A',
        title: 'Card A',
        quantity: 1,
        unit_price: 6,
        created_at: now,
      },
    ];

    const rows = buildPickListRows({
      orders,
      orderItems,
      inventoryItems: items,
      storageLocations: [],
      sortMode: 'by_location',
    });

    expect(rows.map((r) => r.locationSlot)).toEqual(['MTG-63-0019', 'MTG-63-0032']);
  });

  it('7. incrementBoxLabel handles numeric, alphabetic, and alphanumeric box IDs', () => {
    expect(incrementBoxLabel('1')).toBe('2');
    expect(incrementBoxLabel('34')).toBe('35');
    expect(incrementBoxLabel('01')).toBe('02');
    expect(incrementBoxLabel('A')).toBe('B');
    expect(incrementBoxLabel('Z')).toBe('AA');
    expect(incrementBoxLabel('AZ')).toBe('BA');
    expect(incrementBoxLabel('1A')).toBe('1B');
    expect(incrementBoxLabel('1Z')).toBe('2A');
    expect(incrementBoxLabel('A1')).toBe('A2');
    expect(incrementBoxLabel('B09')).toBe('B10');
  });

  it('8. formatChaosCode & advanceChaosStreamPosition support alphanumeric box labels', () => {
    expect(formatChaosCode('MTG', '1A', 1, 3)).toBe('MTG-1A-001');
    expect(formatChaosCode('MTG', 'A', 1, 3)).toBe('MTG-A-001');

    const stream = makeStream({
      current_box_label: '1A',
      current_box_number: 1,
      current_bin_number: 4,
      bin_padding: 3,
    });
    const nextBox = advanceChaosStreamPosition(stream, 'new_box');
    expect(nextBox.current_box_label).toBe('1B');
    expect(nextBox.current_bin_number).toBe(1);
    expect(
      formatChaosCode(
        nextBox.prefix,
        nextBox.current_box_label ?? nextBox.current_box_number,
        nextBox.current_bin_number,
        nextBox.bin_padding,
      ),
    ).toBe('MTG-1B-001');
  });

  it('9. compareChaosLocations sorts alphanumeric and pure-letter boxes in natural walk order', () => {
    const mixed = [
      'MTG-10A-001',
      'MTG-2A-001',
      'MTG-1B-001',
      'MTG-1A-002',
      'MTG-1A-001',
    ];
    expect(mixed.slice().sort(compareChaosLocations)).toEqual([
      'MTG-1A-001',
      'MTG-1A-002',
      'MTG-1B-001',
      'MTG-2A-001',
      'MTG-10A-001',
    ]);

    const alpha = ['MTG-AA-001', 'MTG-B-001', 'MTG-A-001'];
    expect(alpha.slice().sort(compareChaosLocations)).toEqual([
      'MTG-A-001',
      'MTG-B-001',
      'MTG-AA-001',
    ]);
  });
});

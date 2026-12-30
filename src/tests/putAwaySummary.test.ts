import {describe, expect, it} from 'vitest';
import {allocateChaosSlot} from '@/src/lib/locations/chaosAllocator';
import {
  buildPutAwayItemsFromScanItems,
  buildPutAwaySummary,
  formatSingleCardPutAwayToastTitle,
  groupPutAwayByLocation,
  type PutAwayItemInput,
} from '@/src/lib/locations/putAwaySummary';
import type {ChaosStream, ScanItem, StorageLocation} from '@/src/types/domain';

function makeStream(): ChaosStream {
  return {
    id: 'stream-mtg',
    org_id: 'org-1',
    name: 'MTG Singles',
    prefix: 'MTG',
    current_box_number: 63,
    current_bin_number: 31,
    max_cards_per_bin: 50,
    max_bins_per_box: null,
    bin_padding: 4,
    routing_rules: {games: ['Magic: The Gathering']},
    priority: 10,
    is_active: true,
    created_at: '2026-12-30T00:00:00.000Z',
    updated_at: '2026-12-30T00:00:00.000Z',
  };
}

describe('putAwaySummary', () => {
  it('splits a 150-card batch with a 50-card bin limit into 50/50/50 across MTG-63-0031..0033 with accurate anchors', () => {
    let stream = makeStream();
    let locations: StorageLocation[] = [];
    const committed: PutAwayItemInput[] = [];
    const now = '2026-12-30T12:00:00.000Z';

    for (let i = 1; i <= 150; i += 1) {
      const alloc = allocateChaosSlot({
        stream,
        locations,
        incomingQty: 1,
        now,
      });
      stream = alloc.updatedStream;
      for (const bin of alloc.upsertedBins) {
        const idx = locations.findIndex((l) => l.id === bin.id);
        if (idx >= 0) {
          locations[idx] = bin;
        } else {
          locations.push(bin);
        }
      }
      committed.push({
        id: `item-${i}`,
        inventoryItemId: `inv-${i}`,
        cardName: `MTG Card ${i}`,
        setName: 'Foundations',
        cardNumber: String(i),
        finish: 'Regular',
        condition: 'NM',
        quantity: 1,
        locationId: alloc.primaryBin.id,
        locationCode: alloc.primarySlotCode,
        scanIndex: i,
      });
    }

    // Hydrate final bin counts from resulting locations (mirrors handleCommitScanQueue)
    const locMap = new Map(locations.map((l) => [l.id, l]));
    for (const item of committed) {
      const loc = item.locationId ? locMap.get(item.locationId) : undefined;
      item.binCurrentCount = loc?.current_slot_count ?? null;
      item.binCapacity = loc?.slot_capacity ?? loc?.max_capacity ?? null;
    }

    const summary = buildPutAwaySummary(committed);
    expect(summary.totalCards).toBe(150);
    expect(summary.locationCount).toBe(3);

    const [g1, g2, g3] = summary.groups;
    expect(g1.locationCode).toBe('MTG-63-0031');
    expect(g1.totalQty).toBe(50);
    expect(g1.scanIndexRange).toBe('#1–#50');
    expect(g1.firstCard).toBe('MTG Card 1');
    expect(g1.lastCard).toBe('MTG Card 50');
    expect(g1.binCurrentCount).toBe(50);
    expect(g1.binCapacity).toBe(50);
    expect(g1.isFull).toBe(true);

    expect(g2.locationCode).toBe('MTG-63-0032');
    expect(g2.totalQty).toBe(50);
    expect(g2.scanIndexRange).toBe('#51–#100');
    expect(g2.firstCard).toBe('MTG Card 51');
    expect(g2.lastCard).toBe('MTG Card 100');
    expect(g2.binCurrentCount).toBe(50);
    expect(g2.binCapacity).toBe(50);
    expect(g2.isFull).toBe(true);

    expect(g3.locationCode).toBe('MTG-63-0033');
    expect(g3.totalQty).toBe(50);
    expect(g3.scanIndexRange).toBe('#101–#150');
    expect(g3.firstCard).toBe('MTG Card 101');
    expect(g3.lastCard).toBe('MTG Card 150');
    expect(g3.binCurrentCount).toBe(50);
    expect(g3.binCapacity).toBe(50);
    expect(g3.isFull).toBe(true);
  });

  it('sorts groups in natural walk order and places Unassigned last', () => {
    const groups = groupPutAwayByLocation([
      {id: '1', cardName: 'Card A', quantity: 1, locationCode: 'MTG-63-0033', scanIndex: 3},
      {id: '2', cardName: 'Card B', quantity: 1, locationCode: null, scanIndex: 4},
      {id: '3', cardName: 'Card C', quantity: 1, locationCode: 'MTG-63-0031', binCurrentCount: 24, binCapacity: 50, scanIndex: 1},
      {id: '4', cardName: 'Card D', quantity: 1, locationCode: 'MTG-63-0032', scanIndex: 2},
      {id: '5', cardName: 'Card E', quantity: 1, locationCode: 'Unassigned', scanIndex: 5},
    ]);

    expect(groups.map((g) => g.locationCode)).toEqual([
      'MTG-63-0031',
      'MTG-63-0032',
      'MTG-63-0033',
      'Unassigned',
    ]);
    expect(groups[0].isFull).toBe(false);
    expect(groups[3].isUnassigned).toBe(true);
    expect(groups[3].totalQty).toBe(2);
  });

  it('formats single-card put-away toast title with location and bin capacity', () => {
    expect(
      formatSingleCardPutAwayToastTitle({
        cardName: 'Charizard ex',
        locationCode: 'MTG-63-0031',
        binCurrentCount: 39,
        binCapacity: 50,
      }),
    ).toBe('Added Charizard ex → MTG-63-0031 (39 / 50 cards)');

    expect(
      formatSingleCardPutAwayToastTitle({
        cardName: 'Sol Ring',
        locationCode: null,
      }),
    ).toBe('Added Sol Ring → Unassigned');
  });

  it('reconstructs put-away items from persisted ScanItem rows for Scan History', () => {
    const scanItems: ScanItem[] = [
      {
        id: 'scan-1',
        org_id: 'org-1',
        session_id: 'sess-1',
        inventory_item_id: 'inv-1',
        assigned_bin_id: null,
        category: 'Pokémon',
        title: 'Charizard ex',
        set_name: 'Obsidian Flames',
        card_number: '125',
        condition: 'NM',
        confidence: 0.99,
        estimated_price: 12.5,
        status: 'committed',
        raw_ai_payload: {
          location_code: 'PKM-1-0004',
          location_id: 'loc-pkm-4',
          bin_current_count: 18,
          bin_capacity: 50,
          scan_index: 1,
          finish: 'Holo',
        },
        image_url: null,
        created_at: '2026-12-30T00:00:00.000Z',
        updated_at: '2026-12-30T00:00:00.000Z',
      },
    ];

    const items = buildPutAwayItemsFromScanItems({
      scanItems,
      inventoryItems: [],
      storageLocations: [],
    });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      cardName: 'Charizard ex',
      locationCode: 'PKM-1-0004',
      binCurrentCount: 18,
      binCapacity: 50,
      scanIndex: 1,
      finish: 'Holo',
    });
  });
});

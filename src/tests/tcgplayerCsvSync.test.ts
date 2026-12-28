import {describe, expect, it} from 'vitest';
import {
  buildTcgplayerOrderImportDiff,
  exportTcgplayerStagedPricingCsv,
  exportTcgplayerTrackingCsv,
  matchTcgplayerSku,
  parseTcgplayerOrderCsv,
} from '@/src/lib/marketplaces/tcgplayerCsvSync';
import type {InventoryItem, Order} from '@/src/types/domain';

const NOW = '2026-12-28T10:00:00.000Z';

function makeInv(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: 'inv-1',
    org_id: 'org-1',
    sku: 'PKM-MEW-025',
    category: 'Pokémon',
    title: 'Pikachu',
    set_name: '151',
    card_number: '025/165',
    condition: 'NM',
    finish: 'reverse_holo',
    language: 'EN',
    grading_company: null,
    grade_value: null,
    quantity: 4,
    is_bulk: false,
    cost_basis: 0.5,
    market_price: 2.0,
    list_price: 2.5,
    location_id: 'loc-1',
    location_slot: 'A-001',
    image_url: null,
    status: 'listed',
    notes: '',
    tcgplayer_id: '516600',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

describe('TCGplayer CSV round-trip sync', () => {
  it('1. matchTcgplayerSku follows tcgplayer_id -> normalized attributes -> needs_sku_match across TCGs', () => {
    const items: InventoryItem[] = [
      makeInv({id: 'inv-pkm', tcgplayer_id: '516600'}),
      makeInv({
        id: 'inv-mtg',
        sku: 'MTG-MH3-001',
        category: 'Magic: The Gathering',
        title: 'Phlage, Titan of Fire',
        set_name: 'Modern Horizons 3',
        card_number: '197',
        condition: 'NM',
        finish: 'Foil',
        tcgplayer_id: null,
      }),
      makeInv({
        id: 'inv-ygo',
        sku: 'YGO-LOB-001',
        category: 'Yu-Gi-Oh!',
        title: 'Blue-Eyes White Dragon',
        set_name: 'Legend of Blue Eyes',
        card_number: '001',
        condition: 'LP',
        finish: 'Regular',
        tcgplayer_id: null,
      }),
      makeInv({
        id: 'inv-op',
        sku: 'OP-OP05-119',
        category: 'One Piece',
        title: 'Monkey.D.Luffy',
        set_name: 'Awakening of the New Era',
        card_number: '119',
        condition: 'NM',
        finish: 'Regular',
        tcgplayer_id: null,
      }),
    ];

    // 1. Exact tcgplayer_id match
    const byId = matchTcgplayerSku({tcgplayerId: '516600', game: 'Pokémon'}, items);
    expect(byId.status).toBe('matched');
    expect(byId.matchMethod).toBe('tcgplayer_id');
    expect(byId.matchedItem?.id).toBe('inv-pkm');

    // 2. Normalized attributes across MTG, Yu-Gi-Oh!, One Piece
    const mtgMatch = matchTcgplayerSku(
      {
        game: 'Magic',
        setName: 'Modern Horizons 3',
        collectorNumber: '#197',
        condition: 'Near Mint',
        finish: 'Holo',
      },
      items,
    );
    expect(mtgMatch.status).toBe('matched');
    expect(mtgMatch.matchMethod).toBe('normalized_attributes');
    expect(mtgMatch.matchedItem?.id).toBe('inv-mtg');

    const ygoMatch = matchTcgplayerSku(
      {
        game: 'YuGiOh',
        setName: 'Legend of Blue Eyes',
        collectorNumber: '1',
        condition: 'Lightly Played',
        finish: 'Normal',
      },
      items,
    );
    expect(ygoMatch.status).toBe('matched');
    expect(ygoMatch.matchedItem?.id).toBe('inv-ygo');

    const opMatch = matchTcgplayerSku(
      {
        game: 'One Piece Card Game',
        setName: 'Awakening of the New Era',
        collectorNumber: '119',
        condition: 'NM',
        finish: 'Regular',
      },
      items,
    );
    expect(opMatch.status).toBe('matched');
    expect(opMatch.matchedItem?.id).toBe('inv-op');

    // 3. Unmatched item flagged as needs_sku_match
    const unmatched = matchTcgplayerSku(
      {
        game: 'Lorcana',
        setName: 'The First Chapter',
        collectorNumber: '42',
        condition: 'NM',
        finish: 'Foil',
      },
      items,
    );
    expect(unmatched.status).toBe('needs_sku_match');
    expect(unmatched.matchedItem).toBeNull();
  });

  it('2. Order CSV import deduplicates by Order Number, flags >$49.99 & >$250, and routes unmatched SKUs cleanly', () => {
    const inv = [makeInv({id: 'inv-1', quantity: 5, tcgplayer_id: '516600'})];
    const csv = [
      'Order #,FirstName,LastName,Address1,City,State,PostalCode,Country,Product Weight,Value Of Products,Shipping,TCGplayer Id,Product Name,Product Line,Set Name,Number,Condition,Finish,Quantity,Unit Price',
      'TCG-1001,Jane,Doe,123 Main St,Seattle,WA,98101,US,1.2,65.00,4.99,516600,Pikachu,Pokémon,151,025/165,NM,Reverse Holofoil,2,32.50',
      'TCG-1002,John,Smith,456 Oak Ave,Austin,TX,78701,US,2.4,275.00,9.99,999999,Unknown Grail,Lorcana,First Chapter,1,NM,Foil,1,275.00',
    ].join('\n');

    const firstParse = parseTcgplayerOrderCsv(csv, inv, []);
    expect(firstParse.totalOrders).toBe(2);
    expect(firstParse.newOrders).toBe(2);
    expect(firstParse.duplicateOrders).toBe(0);
    expect(firstParse.orders[0].requiresTracking).toBe(true);
    expect(firstParse.orders[0].requiresSignature).toBe(false);
    expect(firstParse.orders[1].requiresTracking).toBe(true);
    expect(firstParse.orders[1].requiresSignature).toBe(true);
    expect(firstParse.unmatchedItems).toHaveLength(1);
    expect(firstParse.unmatchedItems[0].orderNumber).toBe('TCG-1002');

    const diff1 = buildTcgplayerOrderImportDiff({
      orgId: 'org-1',
      parsed: firstParse,
      inventoryItems: inv,
      existingOrders: [],
    });
    expect(diff1.newOrders).toHaveLength(2);
    expect(diff1.updatedInventoryItems).toHaveLength(1);
    expect(diff1.updatedInventoryItems[0].quantity).toBe(3);

    // Re-upload identical CSV with already-imported orders -> 0 new orders, 0 inventory changes
    const secondParse = parseTcgplayerOrderCsv(csv, diff1.updatedInventoryItems, diff1.newOrders);
    expect(secondParse.newOrders).toBe(0);
    expect(secondParse.duplicateOrders).toBe(2);

    const diff2 = buildTcgplayerOrderImportDiff({
      orgId: 'org-1',
      parsed: secondParse,
      inventoryItems: diff1.updatedInventoryItems,
      existingOrders: diff1.newOrders,
    });
    expect(diff2.newOrders).toHaveLength(0);
    expect(diff2.updatedInventoryItems).toHaveLength(0);
    expect(diff2.skippedDuplicates).toBe(2);
  });

  it('3. exportTcgplayerTrackingCsv formats Shipped + carrier for untracked orders and warns when >$49.99 lacks tracking', () => {
    const orders: Order[] = [
      {
        id: 'ord-1',
        org_id: 'org-1',
        platform: 'tcgplayer',
        external_order_id: 'TCG-1001',
        buyer_name: 'Jane Doe',
        status: 'shipped',
        subtotal: 65,
        shipping_amount: 4.99,
        fee_amount: 6.96,
        total_amount: 69.99,
        value_of_products: 65,
        tracking_number: null,
        carrier: 'USPS',
        ordered_at: NOW,
        created_at: NOW,
        updated_at: NOW,
      },
      {
        id: 'ord-2',
        org_id: 'org-1',
        platform: 'tcgplayer',
        external_order_id: 'TCG-1002',
        buyer_name: 'Bob Lee',
        status: 'shipped',
        subtotal: 15,
        shipping_amount: 1.25,
        fee_amount: 1.84,
        total_amount: 16.25,
        value_of_products: 15,
        tracking_number: '9400111899223344556677',
        carrier: 'USPS',
        ordered_at: NOW,
        created_at: NOW,
        updated_at: NOW,
      },
    ];

    const res = exportTcgplayerTrackingCsv(orders);
    expect(res.exportedCount).toBe(2);
    expect(res.untrackedOver50Warnings).toHaveLength(1);
    expect(res.untrackedOver50Warnings[0].orderNumber).toBe('TCG-1001');
    expect(res.csvText).toContain('Order Number,Tracking Number');
    expect(res.csvText).toContain('TCG-1001,Shipped - USPS');
    expect(res.csvText).toContain('TCG-1002,9400111899223344556677');
  });

  it('4. exportTcgplayerStagedPricingCsv validates TCGplayer IDs, duplicates, integer deltas, and >= $0.01 prices', () => {
    const items: InventoryItem[] = [
      makeInv({id: 'i1', tcgplayer_id: '516600', list_price: 4.5}),
      makeInv({id: 'i2', tcgplayer_id: null, list_price: 3.0}),
    ];

    const validRes = exportTcgplayerStagedPricingCsv(items, {
      quantityDeltas: {i1: -1},
    });
    expect(validRes.canDownload).toBe(true);
    expect(validRes.exportedCount).toBe(1);
    expect(validRes.skippedMissingIdItems).toHaveLength(1);
    expect(validRes.csvText).toContain('TCGplayer ID,Add to Quantity,TCG Marketplace Price');
    expect(validRes.csvText).toContain('516600,-1,4.50');
    expect(validRes.summary).toContain('Exported 1 row');

    // Duplicate TCGplayer ID + price < 0.01 + non-integer delta
    const invalidRes = exportTcgplayerStagedPricingCsv(
      [
        makeInv({id: 'd1', tcgplayer_id: '516600', list_price: 4.5}),
        makeInv({id: 'd2', tcgplayer_id: '516600', list_price: 4.5}),
        makeInv({id: 'p1', tcgplayer_id: '516601', list_price: 0, market_price: 0}),
        makeInv({id: 'q1', tcgplayer_id: '516602', list_price: 2.0}),
      ],
      {quantityDeltas: {q1: 1.5}},
    );
    expect(invalidRes.canDownload).toBe(false);
    expect(invalidRes.duplicateIds).toEqual(['516600']);
    expect(invalidRes.invalidPriceItems).toHaveLength(1);
    expect(invalidRes.invalidDeltaItems).toHaveLength(1);
  });
});

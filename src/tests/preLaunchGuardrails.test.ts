import {describe, expect, it} from 'vitest';
import {serializePublicBinderItems} from '@/src/lib/catalog/intelligence';
import {getMarketPriceAgeDays, isMarketPriceStale} from '@/src/lib/currency';
import {parseMarketplaceCsvImport} from '@/src/lib/exports/marketplaceCsv';
import {
  buildCrossChannelSyncJobs,
  processSyncQueueItem,
} from '@/src/lib/marketplaces/syncQueue';
import {buildPickListRows} from '@/src/lib/orders/pickList';
import {
  checkDuplicateScanInMemory,
  computeImageContentHash,
  consumeMonthlyScanQuota,
  recordCompletedScanInMemory,
  resetScanGuardrailsStoreForTest,
  setOrgMonthlyScanUsageForTest,
} from '@/src/lib/scanning/scanGuardrails';
import {getLanguageShortBadge, normalizeLanguage} from '@/src/lib/scanning/language';
import type {
  InventoryItem,
  MarketplaceConnectionSafe,
  MarketplaceListing,
  Order,
  OrderItem,
  StorageLocation,
} from '@/src/types/domain';

const NOW = '2026-12-26T12:00:00.000Z';

function makeInventoryItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: 'inv-1',
    org_id: 'org-1',
    sku: 'PKM-MEW-199',
    category: 'Pokémon',
    title: 'Charizard ex',
    set_name: 'Scarlet & Violet — 151',
    card_number: '199/165',
    condition: 'NM',
    finish: 'holo',
    language: 'JP',
    grading_company: null,
    grade_value: null,
    quantity: 1,
    is_bulk: false,
    cost_basis: 65.0,
    purchase_cost: 65.0,
    market_price: 148.5,
    market_price_usd: 148.5,
    price_updated_at: NOW,
    source_currency: 'USD',
    list_price: 159.99,
    manual_price_override: false,
    location_id: 'loc-1',
    location_slot: 'A-012',
    image_url: 'https://example.com/charizard.jpg',
    status: 'listed',
    notes: 'Private supplier note: bought from local collector',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

describe('Pre-Launch Guardrails & Safety Nets', () => {
  it('1. rejects with HTTP 429 before Gemini is called when monthly scan allowance hits 0', () => {
    resetScanGuardrailsStoreForTest();
    setOrgMonthlyScanUsageForTest('org-quota', 1000);

    const quota = consumeMonthlyScanQuota({
      orgId: 'org-quota',
      planTier: 'starter',
    });

    expect(quota.allowed).toBe(false);
    expect(quota.status).toBe(429);
    expect(quota.remaining).toBe(0);
    expect(quota.message).toContain("You've reached this month's scan limit");
  });

  it('2. duplicate image hash or Idempotency-Key returns existing item without deducting a second credit', () => {
    resetScanGuardrailsStoreForTest();
    const orgId = 'org-dedup';
    const sessionId = 'sess-1';
    const imageHash = computeImageContentHash(['base64-photo-bytes']);
    const idempotencyKey = 'upload-req-1';

    const firstQuota = consumeMonthlyScanQuota({orgId, planTier: 'starter'});
    expect(firstQuota.allowed).toBe(true);
    expect(firstQuota.used).toBe(1);

    const mockResult = {result: {cardName: 'Pikachu', language: 'EN'}};
    recordCompletedScanInMemory({
      orgId,
      sessionId,
      imageHash,
      idempotencyKey,
      result: mockResult,
    });

    const dupByHash = checkDuplicateScanInMemory({
      orgId,
      sessionId,
      imageHash,
    });
    expect(dupByHash.duplicate).toBe(true);
    expect(dupByHash.existingResult).toEqual(mockResult);

    const dupByKey = checkDuplicateScanInMemory({
      orgId,
      sessionId,
      idempotencyKey,
    });
    expect(dupByKey.duplicate).toBe(true);
    expect(dupByKey.existingResult).toEqual(mockResult);
  });

  it('3. non-English Language, Finish, and Condition metadata propagate cleanly to Pull Sheet rows', () => {
    const item = makeInventoryItem({
      language: 'JP',
      finish: 'reverse_holo',
      condition: 'LP',
    });
    const order: Order = {
      id: 'ord-1',
      org_id: 'org-1',
      platform: 'ebay',
      external_order_id: 'EBAY-1001',
      buyer_name: 'Ash Ketchum',
      status: 'paid',
      subtotal: 155.49,
      total_amount: 159.99,
      fee_amount: 21.5,
      shipping_amount: 4.5,
      ordered_at: NOW,
      created_at: NOW,
      updated_at: NOW,
    };
    const line: OrderItem = {
      id: 'line-1',
      org_id: 'org-1',
      order_id: 'ord-1',
      inventory_item_id: 'inv-1',
      sku: item.sku,
      title: item.title,
      quantity: 1,
      unit_price: 159.99,
      created_at: NOW,
    };
    const loc: StorageLocation = {
      id: 'loc-1',
      org_id: 'org-1',
      name: 'Singles Cabinet A',
      prefix: 'A',
      zone: 'Back Room',
      max_capacity: 100,
      last_sequence_num: 12,
      next_prefix: null,
      is_active: true,
      created_at: NOW,
      updated_at: NOW,
    };

    const rows = buildPickListRows({
      orders: [order],
      orderItems: [line],
      inventoryItems: [item],
      storageLocations: [loc],
    });

    expect(rows).toHaveLength(1);
    expect(normalizeLanguage(rows[0].language)).toBe('JP');
    expect(getLanguageShortBadge(rows[0].language)).toBe('JP');
    expect(rows[0].finish).toBe('reverse_holo');
    expect(rows[0].condition).toBe('LP');
    expect(rows[0].locationSlot).toBe('A-012');
  });

  it('4. CSV import rejects bad condition/language/negative qty rows and leaves blank prices as null', () => {
    const csv = [
      'Name,Category,Set Name,Condition,Language,Quantity,Price',
      'Umbreon ex,Pokémon,Prismatic Evolutions,NM,JP,2,',
      'Bad Qty Card,Pokémon,151,NM,EN,-3,10.00',
      'Bad Cond Card,Pokémon,151,MINTY,EN,1,5.00',
      'Bad Lang Card,Pokémon,151,LP,KLINGON,1,5.00',
    ].join('\n');

    const parsed = parseMarketplaceCsvImport(csv);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].title).toBe('Umbreon ex');
    expect(parsed.rows[0].language).toBe('JP');
    expect(parsed.rows[0].listPrice).toBeNull();
    expect(parsed.skippedCount).toBe(3);
    expect(parsed.validationErrors).toHaveLength(3);
  });

  it('5. market prices older than 7 days trigger the stale-price warning flag', () => {
    const nowMs = new Date('2026-12-26T12:00:00.000Z').getTime();
    const nineDaysAgo = '2026-12-17T12:00:00.000Z';
    const twoDaysAgo = '2026-12-24T12:00:00.000Z';

    expect(getMarketPriceAgeDays(nineDaysAgo, nowMs)).toBe(9);
    expect(isMarketPriceStale(nineDaysAgo, nowMs)).toBe(true);
    expect(isMarketPriceStale(twoDaysAgo, nowMs)).toBe(false);
    expect(isMarketPriceStale(null, nowMs)).toBe(false);
  });

  it('6. Public Trade Binder serializer strips cost_basis, purchase_cost, profit_margin, location_slot, and private notes', () => {
    const item = makeInventoryItem();
    const serialized = serializePublicBinderItems([item]);

    expect(serialized).toHaveLength(1);
    const pub = serialized[0] as unknown as Record<string, unknown>;
    expect(pub.title).toBe('Charizard ex');
    expect(pub.language).toBe('JP');
    expect(pub.list_price).toBe(159.99);

    expect(pub).not.toHaveProperty('cost_basis');
    expect(pub).not.toHaveProperty('purchase_cost');
    expect(pub).not.toHaveProperty('profit_margin');
    expect(pub).not.toHaveProperty('location_id');
    expect(pub).not.toHaveProperty('location_slot');
    expect(pub).not.toHaveProperty('room_area');
    expect(pub).not.toHaveProperty('supplier');
    expect(pub).not.toHaveProperty('notes');
  });

  it('7. oversell simulation (qty 1 -> 0) triggers sibling-channel delist and surfaces dead_letter alert on failure', async () => {
    const ebayListing: MarketplaceListing = {
      id: 'lst-ebay',
      org_id: 'org-1',
      inventory_item_id: 'inv-1',
      connection_id: 'conn-ebay',
      platform: 'ebay',
      currency: 'USD',
      external_listing_id: 'EBAY-999',
      status: 'active',
      listed_price: 159.99,
      listed_quantity: 1,
      estimated_fees: 21.5,
      estimated_earnings: 138.49,
      template_id: null,
      rendered_title: 'Charizard ex',
      rendered_description: '',
      rendered_payload: {},
      last_synced_at: NOW,
      created_at: NOW,
      updated_at: NOW,
    };
    const shopifyListing: MarketplaceListing = {
      ...ebayListing,
      id: 'lst-shopify',
      connection_id: 'conn-shopify',
      platform: 'shopify',
      external_listing_id: 'SHOP-888',
    };

    const connections: MarketplaceConnectionSafe[] = [
      {
        id: 'conn-ebay',
        org_id: 'org-1',
        platform: 'ebay',
        account_label: 'eBay Store',
        external_store_id: 'ebay-1',
        status: 'connected',
        mode: 'live',
        token_expires_at: null,
        last_synced_at: NOW,
        created_at: NOW,
        updated_at: NOW,
      },
      {
        id: 'conn-shopify',
        org_id: 'org-1',
        platform: 'shopify',
        account_label: 'Shopify Store',
        external_store_id: 'shop-1',
        status: 'connected',
        mode: 'live',
        token_expires_at: null,
        last_synced_at: NOW,
        created_at: NOW,
        updated_at: NOW,
      },
    ];

    // Selling last copy on eBay -> sibling Shopify must end_listing / decrement to 0
    const jobs = buildCrossChannelSyncJobs({
      orgId: 'org-1',
      inventoryItemId: 'inv-1',
      excludePlatform: 'ebay',
      listings: [ebayListing, shopifyListing],
      connections,
      sku: 'PKM-MEW-199',
      newQuantity: 0,
    });

    expect(jobs).toHaveLength(1);
    expect(jobs[0].platform).toBe('shopify');
    expect(jobs[0].operation).toBe('end_listing');

    // Simulate Shopify sync failure exhausting retries -> dead_letter for Action Center
    const failingAdapter = {
      platform: 'shopify' as const,
      mode: 'live' as const,
      verifyConnection: async () => ({
        platform: 'shopify' as const,
        ok: true,
        badge: 'Live Connected' as const,
        mode: 'live' as const,
        message: 'ok',
        checkedAt: NOW,
      }),
      createListing: async () => ({externalListingId: 'SHOP-888', mode: 'live' as const}),
      updatePrice: async () => ({ok: true, mode: 'live' as const}),
      syncQuantity: async () => ({ok: true, mode: 'live' as const}),
      endListing: async () => {
        throw new Error('Shopify storefront temporarily unreachable');
      },
      parseOrderWebhook: () => null,
    };

    const processed = await processSyncQueueItem(
      {...jobs[0], attempts: 4, max_attempts: 5},
      failingAdapter,
    );
    expect(processed.status).toBe('dead_letter');
    expect(processed.last_error).toContain('Shopify storefront temporarily unreachable');
  });
});

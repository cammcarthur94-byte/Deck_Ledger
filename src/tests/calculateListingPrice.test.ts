import {describe, expect, it} from 'vitest';
import {
  buildListingIdempotencyKey,
  calculateListingPrice,
  classifyBulkPreflightItems,
  findPriceDriftListings,
} from '@/src/lib/pricing/calculateListingPrice';
import type {
  InventoryItem,
  MarketplaceListing,
  PlatformFeeConfig,
  RepricingRule,
} from '@/src/types/domain';

function makeItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  const now = '2026-12-29T00:00:00.000Z';
  return {
    id: 'inv-1',
    org_id: 'org-1',
    sku: 'MEW-006-A',
    category: 'Pokémon',
    title: 'Charizard ex',
    set_name: '151',
    card_number: '006/165',
    condition: 'NM',
    finish: 'holo',
    language: 'EN',
    grading_company: null,
    grade_value: null,
    quantity: 2,
    is_bulk: false,
    cost_basis: 5,
    market_price: 20,
    market_price_usd: 20,
    list_price: 20,
    manual_price_override: false,
    location_id: 'loc-1',
    location_slot: 'B014-001',
    image_url: 'https://example.com/charizard.webp',
    status: 'in_stock',
    notes: '',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeRule(overrides: Partial<RepricingRule> = {}): RepricingRule {
  const now = '2026-12-29T00:00:00.000Z';
  return {
    id: 'rule-1',
    org_id: 'org-1',
    name: 'Rule',
    platform: 'ebay',
    platforms: ['ebay'],
    category: null,
    set_filter: null,
    condition_filter: null,
    language_filter: 'ALL',
    min_market_price: null,
    max_market_price: null,
    skip_non_english: false,
    strategy: 'pct_above',
    adjustment_value: 10,
    min_margin_percent: 10,
    floor_price: 0.25,
    rounding_mode: 'exact',
    priority: 100,
    auto_apply: false,
    is_active: true,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

const FEE_CONFIGS: PlatformFeeConfig[] = [
  {
    id: 'fc-ebay',
    org_id: 'org-1',
    platform: 'ebay',
    percent_fee: 13.25,
    fixed_fee: 0.3,
    created_at: '2026-12-29T00:00:00.000Z',
    updated_at: '2026-12-29T00:00:00.000Z',
  },
];

describe('Deterministic Pricing Engine & Bulk Listing Preflight', () => {
  it('enforces strict precedence: manual_lock > listing_rule > segment_rule > channel_default > global_floor', () => {
    const item = makeItem({market_price: 20, market_price_usd: 20, list_price: 35});
    const channelDefault = makeRule({id: 'r-chan', adjustment_value: 10});
    const segmentRule = makeRule({
      id: 'r-seg',
      category: 'Pokémon',
      condition_filter: 'NM',
      adjustment_value: 25,
    });
    const listingOverride = makeRule({
      id: 'r-list',
      strategy: 'flat_above',
      adjustment_value: 9.5,
    });

    // 1. Manual lock beats everything
    const locked = calculateListingPrice({
      item: {...item, manual_price_override: true},
      platform: 'ebay',
      rules: [channelDefault, segmentRule],
      feeConfigs: FEE_CONFIGS,
      listingOverrideRule: listingOverride,
      listing: {id: 'l-1', listed_price: 42, is_price_locked: true},
    });
    expect(locked.pricingSource).toBe('manual_lock');
    expect(locked.price).toBe(42);

    // 2. Listing rule beats segment & channel
    const listRes = calculateListingPrice({
      item,
      platform: 'ebay',
      rules: [channelDefault, segmentRule],
      feeConfigs: FEE_CONFIGS,
      listingOverrideRule: listingOverride,
    });
    expect(listRes.pricingSource).toBe('listing_rule');
    expect(listRes.appliedRuleId).toBe('r-list');
    expect(listRes.price).toBe(29.5);

    // 3. Segment rule beats channel default
    const segRes = calculateListingPrice({
      item,
      platform: 'ebay',
      rules: [channelDefault, segmentRule],
      feeConfigs: FEE_CONFIGS,
    });
    expect(segRes.pricingSource).toBe('segment_rule');
    expect(segRes.appliedRuleId).toBe('r-seg');
    expect(segRes.price).toBe(25);

    // 4. Channel default when no segment matches
    const chanRes = calculateListingPrice({
      item: {...item, category: 'Magic: The Gathering'},
      platform: 'ebay',
      rules: [channelDefault, segmentRule],
      feeConfigs: FEE_CONFIGS,
    });
    expect(chanRes.pricingSource).toBe('channel_default');
    expect(chanRes.appliedRuleId).toBe('r-chan');
    expect(chanRes.price).toBe(22);

    // 5. Global floor fallback when no rules match
    const floorRes = calculateListingPrice({
      item: {...item, market_price: 0.1, market_price_usd: 0.1, list_price: 0.1},
      platform: 'ebay',
      rules: [],
      feeConfigs: FEE_CONFIGS,
      globalFloorUsd: 0.25,
      roundingMode: 'exact',
    });
    expect(floorRes.pricingSource).toBe('global_floor');
    expect(floorRes.guardrailFlags).toContain('floor_clamped');
    expect(floorRes.price).toBe(0.25);
  });

  it('guards against missing market price ($0.00), flags >25% drops, and applies rounding', () => {
    const missing = calculateListingPrice({
      item: makeItem({market_price: null, market_price_usd: null, list_price: 0}),
      platform: 'ebay',
      rules: [makeRule()],
      feeConfigs: FEE_CONFIGS,
    });
    expect(missing.pricingSource).toBe('missing_price_hold');
    expect(missing.heldForReview).toBe(true);
    expect(missing.price).toBeNull();
    expect(missing.guardrailFlags).toContain('missing_market_price');

    // Drop from 40 -> 20 (50% drop > 25% cap)
    const bigDrop = calculateListingPrice({
      item: makeItem({market_price: 20, market_price_usd: 20, list_price: 40}),
      platform: 'ebay',
      rules: [makeRule({strategy: 'match_market', rounding_mode: 'charm'})],
      feeConfigs: FEE_CONFIGS,
      listing: {id: 'l-2', listed_price: 40, is_price_locked: false},
    });
    expect(bigDrop.heldForReview).toBe(true);
    expect(bigDrop.guardrailFlags).toContain('max_drop_exceeded');
    expect(bigDrop.price).toBe(20.49);

    const nickel = calculateListingPrice({
      item: makeItem({market_price: 10.03, market_price_usd: 10.03}),
      platform: 'ebay',
      rules: [makeRule({strategy: 'match_market'})],
      feeConfigs: FEE_CONFIGS,
      roundingMode: 'nickel',
    });
    expect(nickel.price).toBe(10.05);
  });

  it('detects price drift while skipping is_price_locked listings', () => {
    const item = makeItem({id: 'inv-drift', market_price: 20, market_price_usd: 20});
    const rule = makeRule({id: 'r-sync', adjustment_value: 10}); // expected = 22.00
    const listings: MarketplaceListing[] = [
      {
        id: 'l-drifted',
        org_id: 'org-1',
        inventory_item_id: 'inv-drift',
        connection_id: 'c-1',
        platform: 'ebay',
        external_listing_id: 'ext-1',
        status: 'active',
        listed_price: 19,
        listed_quantity: 1,
        estimated_fees: 2.8,
        estimated_earnings: 16.2,
        template_id: null,
        rendered_title: null,
        rendered_description: null,
        rendered_payload: null,
        is_price_locked: false,
        last_synced_at: null,
        created_at: '',
        updated_at: '',
      },
      {
        id: 'l-locked',
        org_id: 'org-1',
        inventory_item_id: 'inv-drift',
        connection_id: 'c-1',
        platform: 'ebay',
        external_listing_id: 'ext-2',
        status: 'active',
        listed_price: 19,
        listed_quantity: 1,
        estimated_fees: 2.8,
        estimated_earnings: 16.2,
        template_id: null,
        rendered_title: null,
        rendered_description: null,
        rendered_payload: null,
        is_price_locked: true,
        last_synced_at: null,
        created_at: '',
        updated_at: '',
      },
    ];

    const drifted = findPriceDriftListings({
      listings,
      inventoryItems: [item],
      rules: [rule],
      feeConfigs: FEE_CONFIGS,
    });
    expect(drifted).toHaveLength(1);
    expect(drifted[0].listing.id).toBe('l-drifted');
    expect(drifted[0].expectedRulePrice).toBe(22);
    expect(drifted[0].delta).toBe(3);
  });

  it('classifies bulk preflight items (Ready vs Needs fix) and builds deterministic idempotency keys', () => {
    const readyItem = makeItem({id: 'inv-ok'});
    const missingPhoto = makeItem({id: 'inv-nopic', image_url: null});
    const zeroStock = makeItem({id: 'inv-zero', quantity: 0});

    const preflight = classifyBulkPreflightItems({
      items: [readyItem, missingPhoto, zeroStock],
      selectedPlatforms: ['ebay'],
      connections: [],
      rules: [],
      feeConfigs: FEE_CONFIGS,
    });

    expect(preflight.ready.map((r) => r.item.id)).toEqual(['inv-ok']);
    expect(preflight.needsFix.map((r) => [r.item.id, r.blockers])).toEqual([
      ['inv-nopic', ['Missing photo']],
      ['inv-zero', ['Zero stock']],
    ]);

    expect(
      buildListingIdempotencyKey({
        orgId: 'org-1',
        inventoryItemId: 'inv-ok',
        platform: 'ebay',
        batchId: 'batch-99',
      }),
    ).toBe('org-1:inv-ok:ebay:batch-99');
  });
});

import {describe, expect, it} from 'vitest';
import {
  evaluateRepricingRuleForItem,
  generateRepricingProposals,
  selectWinningRuleForListing,
} from '@/src/lib/repricing/engine';
import type {
  InventoryItem,
  MarketplaceListing,
  PlatformFeeConfig,
  RepricingRule,
} from '@/src/types/domain';

const NOW = '2026-12-26T12:00:00.000Z';

function makeItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: 'inv-1',
    org_id: 'org-1',
    sku: 'PKM-PRE-161',
    category: 'Pokémon',
    title: 'Umbreon ex SIR',
    set_name: 'Prismatic Evolutions',
    card_number: '161/131',
    condition: 'NM',
    finish: 'holo',
    language: 'EN',
    grading_company: null,
    grade_value: null,
    quantity: 1,
    is_bulk: false,
    cost_basis: 40,
    market_price: 100,
    market_price_usd: 100,
    source_currency: 'USD',
    list_price: 100,
    manual_price_override: false,
    location_id: null,
    location_slot: null,
    image_url: null,
    status: 'listed',
    notes: '',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeListing(
  platform: MarketplaceListing['platform'],
  overrides: Partial<MarketplaceListing> = {},
): MarketplaceListing {
  return {
    id: `lst-${platform}`,
    org_id: 'org-1',
    inventory_item_id: 'inv-1',
    connection_id: null,
    platform,
    currency: 'USD',
    external_listing_id: null,
    status: 'active',
    listed_price: 100,
    listed_quantity: 1,
    estimated_fees: 0,
    estimated_earnings: 0,
    template_id: null,
    rendered_title: 'Umbreon ex SIR',
    rendered_description: '',
    rendered_payload: {},
    last_synced_at: NOW,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeRule(overrides: Partial<RepricingRule> = {}): RepricingRule {
  return {
    id: 'rule-1',
    org_id: 'org-1',
    name: 'Rule',
    platform: null,
    platforms: null,
    category: null,
    strategy: 'match_market',
    adjustment_value: 0,
    min_margin_percent: 0,
    floor_price: 0.99,
    ceiling_price: null,
    rounding_mode: 'exact',
    skip_non_english: true,
    priority: 10,
    auto_apply: false,
    is_active: true,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

const FEE_CONFIGS: PlatformFeeConfig[] = [
  {
    id: 'fee-ebay',
    org_id: 'org-1',
    platform: 'ebay',
    currency: 'USD',
    percent_fee: 13.25,
    fixed_fee: 0.4,
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: 'fee-shopify',
    org_id: 'org-1',
    platform: 'shopify',
    currency: 'USD',
    percent_fee: 2.9,
    fixed_fee: 0.3,
    created_at: NOW,
    updated_at: NOW,
  },
];

describe('Platform-based Price Rules & Precedence', () => {
  it('1. channel-specific rule (eBay) overrides an All Channels fallback rule for the same card', () => {
    const fallbackRule = makeRule({
      id: 'rule-all',
      name: 'All Channels Fallback',
      platform: null,
      strategy: 'match_market',
      priority: 1,
    });
    const ebayRule = makeRule({
      id: 'rule-ebay',
      name: 'eBay +15% Markup',
      platform: 'ebay',
      platforms: ['ebay'],
      strategy: 'pct_above',
      adjustment_value: 15,
      priority: 50,
    });

    const item = makeItem();
    const winnerEbay = selectWinningRuleForListing(
      [fallbackRule, ebayRule],
      item,
      'ebay',
      100,
    );
    const winnerShopify = selectWinningRuleForListing(
      [fallbackRule, ebayRule],
      item,
      'shopify',
      100,
    );

    expect(winnerEbay?.id).toBe('rule-ebay');
    expect(winnerShopify?.id).toBe('rule-all');
  });

  it('2. different channels (eBay vs. Shopify) calculate independent prices from the same Est. Market Price', () => {
    const ebayRule = makeRule({
      id: 'rule-ebay',
      name: 'eBay +15%',
      platform: 'ebay',
      platforms: ['ebay'],
      strategy: 'pct_above',
      adjustment_value: 15,
      rounding_mode: 'charm',
    });
    const shopifyRule = makeRule({
      id: 'rule-shopify',
      name: 'Shopify Match',
      platform: 'shopify',
      platforms: ['shopify'],
      strategy: 'match_market',
      rounding_mode: 'exact',
    });

    const item = makeItem({market_price: 100, market_price_usd: 100});
    const out = generateRepricingProposals({
      orgId: 'org-1',
      rules: [ebayRule, shopifyRule],
      listings: [
        makeListing('ebay', {listed_price: 90}),
        makeListing('shopify', {listed_price: 90}),
      ],
      inventoryItems: [item],
      feeConfigs: FEE_CONFIGS,
    });

    const ebayProp = out.proposals.find((p) => p.platform === 'ebay');
    const shopifyProp = out.proposals.find((p) => p.platform === 'shopify');
    expect(ebayProp?.proposed_price).toBe(115.49);
    expect(shopifyProp?.proposed_price).toBe(100);
  });

  it('3. fee-offset formula computes the right gross list price, then applies minimum floor and rounding', () => {
    // Target Net = 100% of $100 = $100; eBay fee = 13.25% + $0.40
    // Gross = (100 + 0.40) / (1 - 0.1325) = 100.40 / 0.8675 = 115.73487 -> rounded .99 = 115.99
    const feeOffsetRule = makeRule({
      id: 'rule-fee',
      name: 'eBay Keep 100% Net',
      platform: 'ebay',
      platforms: ['ebay'],
      strategy: 'fee_offset',
      adjustment_value: 100,
      floor_price: 5.0,
      rounding_mode: 'charm',
    });

    const res = evaluateRepricingRuleForItem({
      rule: feeOffsetRule,
      item: makeItem({market_price: 100, market_price_usd: 100}),
      listing: makeListing('ebay'),
      feeConfigs: FEE_CONFIGS,
    });

    expect(res.skippedReason).toBeNull();
    expect(res.proposedPrice).toBe(115.99);

    // Also verify floor_price clamps low-value cards
    const floorRes = evaluateRepricingRuleForItem({
      rule: feeOffsetRule,
      item: makeItem({market_price: 0.5, market_price_usd: 0.5, cost_basis: 0}),
      listing: makeListing('ebay'),
      feeConfigs: FEE_CONFIGS,
    });
    expect(floorRes.proposedPrice).toBe(5.0);
  });

  it('4. Price Locked listings are skipped even when a channel-specific rule matches', () => {
    const ebayRule = makeRule({
      id: 'rule-ebay',
      name: 'eBay +15%',
      platform: 'ebay',
      platforms: ['ebay'],
      strategy: 'pct_above',
      adjustment_value: 15,
    });

    const lockedItem = makeItem({manual_price_override: true});
    const out = generateRepricingProposals({
      orgId: 'org-1',
      rules: [ebayRule],
      listings: [makeListing('ebay', {listed_price: 140, manual_price_override: true})],
      inventoryItems: [lockedItem],
      feeConfigs: FEE_CONFIGS,
    });

    expect(out.proposals).toHaveLength(0);
    expect(out.skippedManualOverrideCount).toBe(1);
  });

  it('5. non-English cards without matching language pricing are skipped safely when skip_non_english is enabled', () => {
    const ebayRule = makeRule({
      id: 'rule-ebay',
      name: 'eBay +15%',
      platform: 'ebay',
      platforms: ['ebay'],
      strategy: 'pct_above',
      adjustment_value: 15,
      skip_non_english: true,
    });

    const jpItem = makeItem({language: 'JP', market_price: 100, market_price_usd: 100});
    const res = evaluateRepricingRuleForItem({
      rule: ebayRule,
      item: jpItem,
      listing: makeListing('ebay'),
      feeConfigs: FEE_CONFIGS,
      hasLanguageSpecificPrice: false,
    });

    expect(res.skippedReason).toBe('non_english_unpriced');
    expect(res.proposedPrice).toBe(100);
  });
});

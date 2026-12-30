// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {CreateListingWizard} from '@/src/components/CreateListingWizard';
import {Sidebar} from '@/src/components/Sidebar';
import {TopBar} from '@/src/components/TopBar';
import {
  buildWizardBatchPayload,
  computePlatformCardPrices,
  DEFAULT_WIZARD_CARD_FILTERS,
  filterAndSortWizardCards,
} from '@/src/lib/listings/listingWizard';
import type {OrgCurrencyContext} from '@/src/lib/currency';
import type {
  InventoryItem,
  MarketplaceConnectionSafe,
  MarketplaceListing,
  MarketplacePlatform,
  PlatformFeeConfig,
  RepricingRule,
} from '@/src/types/domain';

const CURRENCY_CTX: OrgCurrencyContext = {
  baseCurrency: 'CAD',
  fxRates: {USD: 1, CAD: 1.4, EUR: 0.92},
  fxBufferPct: 0,
};

const FEE_CONFIGS: PlatformFeeConfig[] = [
  {
    id: 'fee-ebay',
    org_id: 'org-1',
    platform: 'ebay',
    percent_fee: 13.25,
    fixed_fee: 0.3,
    created_at: '2026-12-29T00:00:00Z',
    updated_at: '2026-12-29T00:00:00Z',
  },
];

function makeItem(overrides: Partial<InventoryItem>): InventoryItem {
  return {
    id: 'item-1',
    org_id: 'org-1',
    sku: 'SKU-1',
    internal_sku: 'DL-B014-001',
    slot_position: 1,
    title: 'Charizard',
    category: 'Pokémon',
    set_name: 'Base Set',
    card_number: '4/102',
    rarity: 'Holo Rare',
    finish: 'Holo / Foil',
    condition: 'NM',
    language: 'EN',
    quantity: 2,
    cost_basis: 5,
    list_price: 14,
    market_price: 10, // USD -> 14.00 CAD
    market_price_usd: 10,
    market_price_currency: 'USD',
    location_id: null,
    image_url: null,
    scan_session_id: null,
    created_at: '2026-12-29T10:00:00Z',
    updated_at: '2026-12-29T10:00:00Z',
    deleted_at: null,
    ...overrides,
  } as InventoryItem;
}

describe('Listing Wizard helpers (/listings/new)', () => {
  it('filters by estimated market value range (min, max, between X and Y, and excludes missing market values when active)', () => {
    const items: InventoryItem[] = [
      makeItem({id: 'cheap', market_price: 0.5, market_price_usd: 0.5}), // 0.70 CAD
      makeItem({id: 'mid', market_price: 5, market_price_usd: 5}), // 7.00 CAD
      makeItem({id: 'high', market_price: 20, market_price_usd: 20}), // 28.00 CAD
      makeItem({id: 'missing', market_price: 0, market_price_usd: 0}), // missing
    ];
    const listings: MarketplaceListing[] = [];

    // No range -> includes missing
    const all = filterAndSortWizardCards(
      items,
      listings,
      DEFAULT_WIZARD_CARD_FILTERS,
      CURRENCY_CTX,
    );
    expect(all).toHaveLength(4);
    expect(all.map((i) => i.id)).toContain('missing');

    // Min only (>= 5 CAD)
    const minOnly = filterAndSortWizardCards(
      items,
      listings,
      {...DEFAULT_WIZARD_CARD_FILTERS, minMarketValue: '5'},
      CURRENCY_CTX,
    );
    expect(minOnly.map((i) => i.id)).toEqual(['mid', 'high']);

    // Max only (<= 10 CAD)
    const maxOnly = filterAndSortWizardCards(
      items,
      listings,
      {...DEFAULT_WIZARD_CARD_FILTERS, maxMarketValue: '10'},
      CURRENCY_CTX,
    );
    expect(maxOnly.map((i) => i.id)).toEqual(['mid', 'cheap']);

    // Between 1 and 20 CAD (inclusive)
    const between = filterAndSortWizardCards(
      items,
      listings,
      {...DEFAULT_WIZARD_CARD_FILTERS, minMarketValue: '1', maxMarketValue: '20'},
      CURRENCY_CTX,
    );
    expect(between.map((i) => i.id)).toEqual(['mid']);
  });

  it('sorts by recently added (newest first) and filters by date windows (today, 7d, 30d)', () => {
    const nowMs = Date.parse('2026-12-29T18:00:00Z');
    const items: InventoryItem[] = [
      makeItem({id: 'old-40d', created_at: '2026-11-15T12:00:00Z'}),
      makeItem({id: 'day-10', created_at: '2026-12-19T12:00:00Z'}),
      makeItem({id: 'day-2', created_at: '2026-12-27T12:00:00Z'}),
      makeItem({id: 'today-1', created_at: '2026-12-29T12:00:00Z'}),
    ];

    const newestFirst = filterAndSortWizardCards(
      items,
      [],
      DEFAULT_WIZARD_CARD_FILTERS,
      CURRENCY_CTX,
      nowMs,
    );
    expect(newestFirst.map((i) => i.id)).toEqual([
      'today-1',
      'day-2',
      'day-10',
      'old-40d',
    ]);

    const today = filterAndSortWizardCards(
      items,
      [],
      {...DEFAULT_WIZARD_CARD_FILTERS, dateWindow: 'today'},
      CURRENCY_CTX,
      nowMs,
    );
    expect(today.map((i) => i.id)).toEqual(['today-1']);

    const last7d = filterAndSortWizardCards(
      items,
      [],
      {...DEFAULT_WIZARD_CARD_FILTERS, dateWindow: '7d'},
      CURRENCY_CTX,
      nowMs,
    );
    expect(last7d.map((i) => i.id)).toEqual(['today-1', 'day-2']);

    const last30d = filterAndSortWizardCards(
      items,
      [],
      {...DEFAULT_WIZARD_CARD_FILTERS, dateWindow: '30d'},
      CURRENCY_CTX,
      nowMs,
    );
    expect(last30d.map((i) => i.id)).toEqual(['today-1', 'day-2', 'day-10']);
  });

  it('computes Step 3 rule vs manual pricing, locks per-card manual overrides, and flags missing market prices', () => {
    const rule = {
      id: 'rule-ebay-1',
      org_id: 'org-1',
      name: 'eBay +10%',
      platform: 'ebay',
      platforms: ['ebay'],
      is_active: true,
      auto_apply: false,
      category: 'all',
      strategy: 'pct_above',
      adjustment_value: 10,
      min_margin_percent: 15,
      floor_price: 0.25,
      rounding_mode: 'none',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    } as unknown as RepricingRule;

    const pricedItem = makeItem({
      id: 'item-priced',
      market_price: 10,
      market_price_usd: 10, // 14.00 CAD * 1.10 = 15.40 CAD
    });
    const unpricedItem = makeItem({
      id: 'item-unpriced',
      title: 'Mystery Promo',
      list_price: 0,
      market_price: 0,
      market_price_usd: 0,
    });
    const overriddenItem = makeItem({
      id: 'item-override',
      market_price: 10,
      market_price_usd: 10,
    });

    const rows = computePlatformCardPrices({
      items: [pricedItem, unpricedItem, overriddenItem],
      platform: 'ebay',
      mode: 'rule',
      rules: [rule],
      feeConfigs: FEE_CONFIGS,
      currencyCtx: CURRENCY_CTX,
      manualPrices: {'item-override': 25},
      lockedItemIds: new Set(['item-override']),
    });

    expect(rows[0].price).toBeCloseTo(15.49, 2);
    expect(rows[0].acquisitionCost).toBe(5);
    expect(rows[0].estFees).toBeGreaterThan(0);
    expect(rows[0].estNet).toBeCloseTo(15.49 - (rows[0].estFees ?? 0), 2);
    expect(rows[0].estProfit).toBeCloseTo((rows[0].estNet ?? 0) - 5, 2);
    expect(rows[0].appliedRuleId).toBe('rule-ebay-1');
    expect(rows[0].isPriceLocked).toBe(false);
    expect(rows[0].needsPrice).toBe(false);

    // Unpriced item never silently becomes $0.00
    expect(rows[1].price).toBeNull();
    expect(rows[1].needsPrice).toBe(true);
    expect(rows[1].pricingSource).toBe('missing_price_hold');

    // Per-card manual override stays locked while others use the rule
    expect(rows[2].price).toBe(25);
    expect(rows[2].isPriceLocked).toBe(true);
    expect(rows[2].pricingSource).toBe('manual_lock');

    // Build payload saving unpriced as draft
    const connections: MarketplaceConnectionSafe[] = [
      {
        id: 'conn-ebay',
        org_id: 'org-1',
        platform: 'ebay',
        status: 'connected',
        account_label: 'eBay Store',
        external_store_id: null,
        mode: 'live',
        token_expires_at: null,
        last_synced_at: null,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ];
    const payload = buildWizardBatchPayload({
      orgId: 'org-1',
      selectedPlatforms: ['ebay'],
      rowsByPlatform: {ebay: rows} as Record<MarketplacePlatform, typeof rows>,
      templateIdByPlatform: {ebay: ''} as Record<MarketplacePlatform, string>,
      connections,
      templates: [],
      feeConfigs: FEE_CONFIGS,
      currencyCtx: CURRENCY_CTX,
      saveUnpricedAsDraft: true,
    });

    expect(payload.publishedCount).toBe(2);
    expect(payload.draftCount).toBe(1);
    expect(payload.jobs).toHaveLength(2);
    expect(payload.listings[0].applied_rule_id).toBe('rule-ebay-1');
    expect(payload.listings[1].status).toBe('draft');
    expect(payload.listings[2].is_price_locked).toBe(true);
  });

  it('renders Sales / Listings / Create Listings breadcrumb, highlights Listings in Sidebar, and auto-populates Step 3 rule prices', async () => {
    const navContainer = document.createElement('div');
    document.body.appendChild(navContainer);
    const navRoot = createRoot(navContainer);

    await act(async () => {
      navRoot.render(
        <>
          <TopBar
            activeView="listings_new"
            runtimeMode="demo"
            userEmail="owner@shop.test"
            onOpenMobileMenu={vi.fn()}
            onOpenAddInventory={vi.fn()}
            onOpenAccountModal={vi.fn()}
          />
          <Sidebar
            activeView="listings_new"
            onSelectView={vi.fn()}
            orgName="Lighthouse TCG"
            planTier="pro"
            actionCount={0}
            mobileOpen={false}
            onCloseMobile={vi.fn()}
          />
        </>,
      );
    });

    expect(navContainer.textContent).toContain('Sales');
    expect(navContainer.textContent).toContain('Listings');
    expect(navContainer.textContent).toContain('Create Listings');
    const activeNavButtons = Array.from(
      navContainer.querySelectorAll('button[aria-current="page"]'),
    );
    expect(activeNavButtons.length).toBeGreaterThan(0);
    expect(
      activeNavButtons.every(
        (btn) =>
          btn.getAttribute('aria-label') === 'Listings' ||
          btn.textContent?.includes('Listings'),
      ),
    ).toBe(true);

    const rule = {
      id: 'rule-ebay-auto',
      org_id: 'org-1',
      name: 'Ebay',
      platform: 'ebay',
      platforms: ['ebay'],
      is_active: true,
      auto_apply: false,
      category: 'all',
      strategy: 'pct_above',
      adjustment_value: 15,
      min_margin_percent: 15,
      floor_price: 0.25,
      rounding_mode: 'charm',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    } as unknown as RepricingRule;

    const pricedItem = makeItem({
      id: 'item-auto-1',
      title: 'Pikachu',
      market_price: 10,
      market_price_usd: 10,
    });

    const connections: MarketplaceConnectionSafe[] = [
      {
        id: 'conn-ebay',
        org_id: 'org-1',
        platform: 'ebay',
        status: 'connected',
        account_label: 'eBay Store',
        external_store_id: null,
        mode: 'live',
        token_expires_at: null,
        last_synced_at: null,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ];

    const wizardContainer = document.createElement('div');
    document.body.appendChild(wizardContainer);
    const wizardRoot = createRoot(wizardContainer);

    await act(async () => {
      wizardRoot.render(
        <CreateListingWizard
          orgId="org-1"
          inventoryItems={[pricedItem]}
          existingListings={[]}
          storageLocations={[]}
          connections={connections}
          templates={[]}
          repricingRules={[rule]}
          feeConfigs={FEE_CONFIGS}
          currencyCtx={CURRENCY_CTX}
          initialSelectedItemIds={['item-auto-1']}
          onBackToListings={vi.fn()}
          onOpenPriceRules={vi.fn()}
          onPublish={vi.fn()}
        />,
      );
    });

    const continueToCards = Array.from(
      wizardContainer.querySelectorAll('button'),
    ).find((b) => b.textContent?.includes('Continue to Cards'));
    expect(continueToCards).toBeTruthy();
    await act(async () => {
      continueToCards?.click();
    });

    const continueToPricing = Array.from(
      wizardContainer.querySelectorAll('button'),
    ).find((b) => b.textContent?.includes('Continue to Pricing'));
    expect(continueToPricing).toBeTruthy();
    await act(async () => {
      continueToPricing?.click();
    });

    const priceInput = wizardContainer.querySelector(
      'input[aria-label="Listing price for Pikachu on eBay"]',
    ) as HTMLInputElement | null;
    expect(priceInput).toBeTruthy();
    expect(Number(priceInput?.value)).toBeGreaterThan(0);
    expect(wizardContainer.textContent).not.toContain('Needs price');

    await act(async () => {
      navRoot.unmount();
      wizardRoot.unmount();
    });
    navContainer.remove();
    wizardContainer.remove();
  });
});

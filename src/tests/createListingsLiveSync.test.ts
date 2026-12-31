import {describe, expect, it, vi} from 'vitest';
import {buildWizardBatchPayload, type WizardCardPriceRow} from '@/src/lib/listings/listingWizard';
import {
  summarizeMarketplaceSyncOutcome,
  triggerMarketplaceSyncWorker,
} from '@/src/lib/marketplaces/publishSync';
import {persistWorkspaceDiff} from '@/src/lib/workspaceDb';
import type {OrgCurrencyContext} from '@/src/lib/currency';
import type {
  InventoryItem,
  MarketplaceConnectionSafe,
  MarketplacePlatform,
  PlatformFeeConfig,
} from '@/src/types/domain';

const {fetchWithAuthMock} = vi.hoisted(() => ({fetchWithAuthMock: vi.fn()}));
vi.mock('@/src/lib/supabaseClient', () => ({fetchWithAuth: fetchWithAuthMock}));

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
  {
    id: 'fee-shopify',
    org_id: 'org-1',
    platform: 'shopify',
    percent_fee: 2.9,
    fixed_fee: 0.3,
    created_at: '2026-12-29T00:00:00Z',
    updated_at: '2026-12-29T00:00:00Z',
  },
];

function makeItem(): InventoryItem {
  return {
    id: 'item-1',
    org_id: 'org-1',
    sku: 'SKU-1',
    internal_sku: 'DL-B014-001',
    slot_position: 1,
    title: 'Pikachu',
    category: 'Pokémon',
    set_name: 'Base Set',
    card_number: '58/102',
    rarity: 'Common',
    finish: 'Normal',
    condition: 'NM',
    language: 'EN',
    quantity: 1,
    cost_basis: 2,
    list_price: 15,
    market_price: 10,
    market_price_usd: 10,
    market_price_currency: 'USD',
    location_id: null,
    image_url: null,
    scan_session_id: null,
    created_at: '2026-12-29T10:00:00Z',
    updated_at: '2026-12-29T10:00:00Z',
    deleted_at: null,
  } as unknown as InventoryItem;
}

function makeConnection(platform: MarketplacePlatform): MarketplaceConnectionSafe {
  return {
    id: `conn-${platform}`,
    org_id: 'org-1',
    platform,
    account_label: `${platform} live store`,
    external_store_id: 'store-1',
    status: 'connected',
    mode: 'live',
    token_expires_at: null,
    last_synced_at: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
}

describe('Create Listings live marketplace sync', () => {
  it('keeps live Shopify and eBay listings pending with null external IDs, enqueues publish jobs, and calls the authenticated sync worker', async () => {
    const item = makeItem();
    const row: WizardCardPriceRow = {
      item,
      marketInCurrency: 14,
      acquisitionCost: 2,
      price: 15,
      expectedRulePrice: null,
      appliedRuleId: null,
      pricingSource: 'manual_lock',
      isPriceLocked: true,
      needsPrice: false,
      estFees: 1,
      estNet: 14,
      estProfit: 12,
    };
    const payload = buildWizardBatchPayload({
      orgId: 'org-1',
      selectedPlatforms: ['shopify', 'ebay'],
      rowsByPlatform: {shopify: [row], ebay: [row]} as Record<
        MarketplacePlatform,
        WizardCardPriceRow[]
      >,
      templateIdByPlatform: {shopify: '', ebay: ''} as Record<MarketplacePlatform, string>,
      
      connections: [makeConnection('shopify'), makeConnection('ebay')],
      templates: [],
      feeConfigs: FEE_CONFIGS,
      currencyCtx: CURRENCY_CTX,
      saveUnpricedAsDraft: false,
    });

    expect(payload.listings).toHaveLength(2);
    expect(payload.listings.every((listing) => listing.status === 'pending')).toBe(true);
    expect(payload.listings.every((listing) => listing.status !== 'active')).toBe(true);
    expect(payload.listings.every((listing) => listing.external_listing_id === null)).toBe(true);
    expect(payload.jobs).toHaveLength(2);
    expect(payload.jobs.every((job) => job.operation === 'publish_listing')).toBe(true);
    expect(payload.jobs.every((job) => job.status === 'queued')).toBe(true);

    const upsertedByTable = new Map<string, Array<Record<string, unknown>>>();
    const fakeSupabase = {
      from: (table: string) => ({
        upsert: async (rows: Array<Record<string, unknown>>) => {
          upsertedByTable.set(table, rows);
          return {error: null};
        },
      }),
    };
    await persistWorkspaceDiff(
      'org-1',
      {
        listingBatches: {upserts: [payload.batch]},
        marketplaceListings: {upserts: payload.listings},
        syncQueue: {upserts: payload.jobs},
      },
      fakeSupabase as never,
    );

    const persistedListings = upsertedByTable.get('marketplace_listings') ?? [];
    const persistedJobs = upsertedByTable.get('marketplace_sync_queue') ?? [];
    expect(persistedListings.every((row) => row.status === 'pending')).toBe(true);
    expect(persistedListings.every((row) => row.external_listing_id === null)).toBe(true);
    expect(persistedJobs).toHaveLength(2);
    expect(persistedJobs.every((job) => job.operation === 'publish_listing')).toBe(true);
    expect(persistedJobs.every((job) => job.status === 'queued')).toBe(true);

    fetchWithAuthMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          processed: 2,
          succeeded: 2,
          retrying: 0,
          deadLettered: 0,
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      ),
    );
    const result = await triggerMarketplaceSyncWorker('org-1');

    expect(fetchWithAuthMock).toHaveBeenCalledWith(
      '/api/marketplaces/sync-worker',
      expect.objectContaining({
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({orgId: 'org-1'}),
      }),
    );
    expect(result.succeeded).toBe(2);
    expect(summarizeMarketplaceSyncOutcome(result, 2).tone).toBe('success');
  });

  it('reports non-2xx worker responses and dead-lettered jobs as failures', async () => {
    fetchWithAuthMock.mockResolvedValueOnce(
      new Response(JSON.stringify({error: 'Sync worker unavailable'}), {
        status: 503,
        headers: {'Content-Type': 'application/json'},
      }),
    );
    await expect(triggerMarketplaceSyncWorker('org-1')).rejects.toThrow(
      'Sync worker unavailable',
    );

    const summary = summarizeMarketplaceSyncOutcome(
      {ok: true, processed: 1, succeeded: 0, retrying: 0, deadLettered: 1},
      1,
    );
    expect(summary.tone).toBe('error');
    expect(summary.failed).toBe(1);
    expect(summary.message).toMatch(/failed/i);
  });
});

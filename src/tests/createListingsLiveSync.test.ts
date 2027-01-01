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
  it('re-submitting an existing card and platform updates the existing row and queues the job with the persisted listing id', async () => {
    const listingUpserts: Array<{
      rows: Array<Record<string, unknown>>;
      options?: Record<string, unknown>;
    }> = [];
    const queueUpserts: Array<Record<string, unknown>> = [];
    const existingRowId = '11111111-1111-4111-8111-111111111111';
    const clientListingId = '22222222-2222-4222-8222-222222222222';
    const duplicateClientId = '33333333-3333-4333-8333-333333333333';
    const fakeSupabase = {
      from: (table: string) => ({
        upsert: (rows: Array<Record<string, unknown>>, options?: Record<string, unknown>) => {
          if (table === 'marketplace_listings') {
            listingUpserts.push({rows, options});
            const persisted = rows.map((row) => ({
              ...row,
              id:
                row.org_id === 'org-1' &&
                row.inventory_item_id === 'item-1' &&
                row.platform === 'shopify'
                  ? existingRowId
                  : '44444444-4444-4444-8444-444444444444',
            }));
            return {select: async () => ({data: persisted, error: null})};
          }
          if (table === 'marketplace_sync_queue') {
            queueUpserts.push(...rows);
          }
          return {error: null};
        },
      }),
    };

    const baseListing = {
      id: clientListingId,
      org_id: 'org-1',
      inventory_item_id: 'item-1',
      connection_id: 'conn-shopify',
      platform: 'shopify' as const,
      external_listing_id: null,
      status: 'pending' as const,
      listed_price: 15,
      currency: 'CAD' as const,
      listed_quantity: 1,
      estimated_fees: 1,
      estimated_earnings: 14,
      template_id: null,
      rendered_title: 'Pikachu',
      rendered_description: 'Near Mint',
      rendered_payload: {condition: 'NM'},
      last_synced_at: null,
      created_at: '2026-12-31T12:00:00.000Z',
      updated_at: '2026-12-31T12:00:00.000Z',
    };

    await persistWorkspaceDiff(
      'org-1',
      {
        marketplaceListings: {
          upserts: [
            baseListing,
            {...baseListing, id: duplicateClientId, listed_price: 16},
          ],
        },
        syncQueue: {
          upserts: [
            {
              id: 'job-1',
              org_id: 'org-1',
              connection_id: 'conn-shopify',
              listing_id: clientListingId,
              platform: 'shopify',
              operation: 'publish_listing',
              payload: {
                listingId: clientListingId,
                inventoryItemId: 'item-1',
                price: 16,
              },
              status: 'queued',
              attempts: 0,
              max_attempts: 5,
              next_attempt_at: '2026-12-31T12:00:00.000Z',
              last_error: null,
              created_at: '2026-12-31T12:00:00.000Z',
              updated_at: '2026-12-31T12:00:00.000Z',
            },
          ],
        },
      },
      fakeSupabase as never,
    );

    expect(listingUpserts).toHaveLength(1);
    expect(listingUpserts[0].options).toEqual({
      onConflict: 'org_id,inventory_item_id,platform',
    });
    expect(listingUpserts[0].rows).toHaveLength(1);
    expect(listingUpserts[0].rows[0]).not.toHaveProperty('id');
    expect(listingUpserts[0].rows[0].listed_price).toBe(16);

    expect(queueUpserts).toHaveLength(1);
    expect(queueUpserts[0].listing_id).toBe(existingRowId);
    expect((queueUpserts[0].payload as Record<string, unknown>).listingId).toBe(existingRowId);
  });

  it('marks a Wizard Step 3 photo-source override on the queued publish job', () => {
    const item = {
      ...makeItem(),
      scan_image_url: 'https://storage.example.com/card-photos/org-1/scan.webp',
      catalog_image_url: 'https://cdn.example.com/catalog.webp',
      listing_image_source: 'auto',
    } as unknown as InventoryItem;
    const row: WizardCardPriceRow = {
      item,
      marketInCurrency: 10,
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
      selectedPlatforms: ['shopify'],
      rowsByPlatform: {shopify: [row]} as Record<MarketplacePlatform, WizardCardPriceRow[]>,
      templateIdByPlatform: {shopify: ''} as Record<MarketplacePlatform, string>,
      connections: [makeConnection('shopify')],
      templates: [],
      feeConfigs: FEE_CONFIGS,
      currencyCtx: CURRENCY_CTX,
      saveUnpricedAsDraft: false,
      orgSettings: {photoSourceThreshold: 20, watermarkEnabled: false},
      imageSourceOverridesByItem: {[item.id]: 'scan'},
    });

    const jobPayload = payload.jobs[0].payload as Record<string, unknown>;
    expect(jobPayload.imageSourceOverride).toBe('scan');
    expect(jobPayload.explicitImageUrl).toBe(true);
    expect(jobPayload.imageUrl).toBe('https://storage.example.com/card-photos/org-1/scan.webp');
  });
});

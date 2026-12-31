import {describe, expect, it, vi} from 'vitest';
import {persistListingPublishUpdate, processSyncQueueItem} from '@/src/lib/marketplaces/syncQueue';
import type {MarketplaceAdapter} from '@/src/lib/marketplaces/types';
import type {MarketplaceSyncQueueItem} from '@/src/types/domain';
import {persistWorkspaceDiff} from '@/src/lib/workspaceDb';

const NOW = new Date('2026-12-31T12:00:00.000Z');

function makeJob(overrides: Partial<MarketplaceSyncQueueItem> = {}): MarketplaceSyncQueueItem {
  return {
    id: 'job-1',
    org_id: 'org-1',
    connection_id: 'conn-1',
    listing_id: 'lst-1',
    platform: 'shopify',
    operation: 'publish_listing',
    payload: {
      inventoryItemId: 'inv-1',
      sku: 'PKM-001',
      title: 'Pikachu',
      description: 'Near Mint',
      price: 10,
      quantity: 1,
      condition: 'NM',
    },
    status: 'queued',
    attempts: 0,
    max_attempts: 5,
    next_attempt_at: NOW.toISOString(),
    last_error: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...overrides,
  };
}

function makeAdapter(overrides: Partial<MarketplaceAdapter> = {}): MarketplaceAdapter {
  return {
    platform: 'shopify',
    mode: 'live',
    requiresExternalListingId: true,
    verifyConnection: vi.fn(),
    createListing: async () => ({externalListingId: 'SHOP-123', mode: 'live' as const}),
    updatePrice: async () => ({ok: true, mode: 'live' as const}),
    syncQuantity: async () => ({ok: true, mode: 'live' as const}),
    endListing: async () => ({ok: true, mode: 'live' as const}),
    parseOrderWebhook: () => null,
    ...overrides,
  };
}

describe('marketplace_listings publish guard', () => {
  it('persists queued and failed listing upserts with external_listing_id null', async () => {
    const upsertedPayloads: Array<Array<Record<string, unknown>>> = [];
    const fakeSupabase = {
      from: () => ({
        upsert: (rows: Array<Record<string, unknown>>) => {
          upsertedPayloads.push(rows);
          return {
            select: async () => ({data: rows, error: null}),
          };
        },
      }),
    };
    const baseListing = {
      id: 'lst-queued',
      org_id: 'org-1',
      inventory_item_id: 'inv-1',
      connection_id: 'conn-1',
      platform: 'shopify' as const,
      external_listing_id: null,
      status: 'draft' as const,
      listed_price: 10,
      listed_quantity: 1,
      estimated_fees: 0,
      estimated_earnings: 10,
      template_id: null,
      rendered_title: 'Pikachu',
      rendered_description: 'Near Mint',
      rendered_payload: {},
      last_synced_at: null,
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    };

    await persistWorkspaceDiff(
      'org-1',
      {
        marketplaceListings: {
          upserts: [baseListing, {...baseListing, id: 'lst-failed', inventory_item_id: 'inv-2', status: 'failed'}],
        },
      },
      fakeSupabase as never,
    );

    expect(upsertedPayloads).toHaveLength(1);
    expect(upsertedPayloads[0]).toHaveLength(2);
    expect(upsertedPayloads[0][0].external_listing_id).toBeNull();
    expect(upsertedPayloads[0][1].external_listing_id).toBeNull();
    expect(upsertedPayloads[0][1].status).toBe('failed');
  });

  it('persists the live adapter external ID and marks the listing active', async () => {
    const updated = await processSyncQueueItem(makeJob(), makeAdapter(), NOW);

    expect(updated.status).toBe('succeeded');
    expect(updated.listingUpdate).toEqual({
      id: 'lst-1',
      external_listing_id: 'SHOP-123',
      status: 'active',
      last_error: null,
      last_synced_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    });

    const updates: Array<Record<string, unknown>> = [];
    const fakeSupabase = {
      from: (table: string) => ({
        update: (patch: Record<string, unknown>) => ({
          eq: (column: string, value: unknown) => ({
            eq: async (orgColumn: string, orgId: string) => {
              updates.push({table, [column]: value, [orgColumn]: orgId, ...patch});
              return {error: null};
            },
          }),
        }),
      }),
    };

    const result = await persistListingPublishUpdate(
      fakeSupabase as never,
      'org-1',
      updated.listingUpdate!,
    );

    expect(result.error).toBeNull();
    expect(updates[0]).toMatchObject({
      table: 'marketplace_listings',
      org_id: 'org-1',
      id: 'lst-1',
      external_listing_id: 'SHOP-123',
      status: 'active',
    });
  });

  it('fails loudly and marks the listing failed with last_error when a live adapter returns a null or empty ID', async () => {
    for (const externalListingId of [null, '', '   ']) {
      const adapter = makeAdapter({
        createListing: async () => ({externalListingId, mode: 'live' as const}),
      });
      const updated = await processSyncQueueItem(makeJob(), adapter, NOW);

      expect(updated.status).toBe('dead_letter');
      expect(updated.last_error).toMatch(/no external listing ID/i);
      expect(updated.listingUpdate).toEqual({
        id: 'lst-1',
        status: 'failed',
        last_error: updated.last_error,
        updated_at: NOW.toISOString(),
      });

      const terminal = await processSyncQueueItem(makeJob({attempts: 4}), adapter, NOW);
      expect(terminal.status).toBe('dead_letter');
      expect(terminal.listingUpdate?.status).toBe('failed');
      expect(terminal.listingUpdate?.last_error).toMatch(/no external listing ID/i);
    }
  });

  it('allows CSV-staged channels to complete without an API external listing ID', async () => {
    const adapter = makeAdapter({
      platform: 'tcgplayer',
      requiresExternalListingId: false,
      createListing: async () => ({externalListingId: null, mode: 'live' as const}),
    });
    const updated = await processSyncQueueItem(makeJob({platform: 'tcgplayer'}), adapter, NOW);

    expect(updated.status).toBe('succeeded');
    expect(updated.listingUpdate).toEqual({
      id: 'lst-1',
      status: 'active',
      last_error: null,
      last_synced_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    });
  });
});

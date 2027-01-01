import type {Request, Response} from 'express';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {MarketplaceAdapter} from '@/src/lib/marketplaces/types';
import type {MarketplaceSyncQueueItem} from '@/src/types/domain';

process.env.SUPABASE_URL = '';
process.env.VITE_SUPABASE_URL = '';

const createListingMock = vi.fn(async (..._args: unknown[]) => ({
  externalListingId: 'SHOP-123',
  mode: 'live' as const,
}));
const createSignedUrlMock = vi.fn(
  async (bucket: string, path: string, expiresIn: number) => ({
    data: {
      signedUrl: `https://project.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=fresh-token`,
    },
    error: null as {message: string} | null,
    expiresIn,
  }),
);
const queueUpdates: Array<Record<string, unknown>> = [];
const inventoryItem = {
  image_url:
    'https://project.supabase.co/storage/v1/object/sign/card-photos/org-1/card-1.webp?token=expired-token',
  scan_image_url:
    'https://project.supabase.co/storage/v1/object/sign/card-photos/org-1/card-1.webp?token=expired-token',
  catalog_image_url: 'https://cdn.example.com/cards/card-1.jpg',
  watermarked_image_url: null,
  listing_image_source: null,
  list_price: 25,
  market_price: 30,
};

const job: MarketplaceSyncQueueItem = {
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
    price: 25,
    quantity: 1,
    condition: 'NM',
  },
  status: 'queued',
  attempts: 0,
  max_attempts: 5,
  next_attempt_at: '2026-12-31T12:00:00.000Z',
  last_error: null,
  created_at: '2026-12-31T11:59:00.000Z',
  updated_at: '2026-12-31T11:59:00.000Z',
};

function makeSupabase() {
  const from = (table: string) => {
    let op: 'select' | 'update' = 'select';
    const builder: Record<string, unknown> = {
      select: () => builder,
      update: (payload: Record<string, unknown>) => {
        op = 'update';
        if (table === 'marketplace_sync_queue') queueUpdates.push(payload);
        return builder;
      },
      eq: () => builder,
      lt: () => builder,
      in: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => {
        if (table === 'inventory_items') return {data: inventoryItem, error: null};
        return {data: null, error: null};
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
        let value: unknown = {data: null, error: null};
        if (op === 'select' && table === 'organizations') {
          value = {data: [{id: 'org-1', settings: {}}], error: null};
        } else if (op === 'select' && table === 'marketplace_connections') {
          value = {
            data: [
              {
                id: 'conn-1',
                org_id: 'org-1',
                platform: 'shopify',
                account_label: 'shop.myshopify.com',
                external_store_id: 'shop.myshopify.com',
                status: 'connected',
                mode: 'live',
                encrypted_access_token: 'token',
                encrypted_refresh_token: null,
                encrypted_webhook_secret: null,
                token_expires_at: null,
                settings: {},
              },
            ],
            error: null,
          };
        }
        return Promise.resolve(value).then(resolve, reject);
      },
    };
    return builder;
  };

  return {
    from,
    rpc: vi.fn(async () => ({data: [job], error: null})),
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: (path: string, expiresIn: number) =>
          createSignedUrlMock(bucket, path, expiresIn),
      }),
    },
  };
}

let fakeSupabase = makeSupabase();

vi.mock('@/src/lib/marketplaces/serverClient', () => ({
  getServiceSupabase: () => fakeSupabase,
  authorizeOrgAdminRequest: async () => ({ok: true, userId: 'user-1'}),
}));

vi.mock('@/src/lib/cron/sync-tcgcsv', () => ({
  verifyCronAuthorization: () => true,
}));

vi.mock('@/src/lib/marketplaces/factory', () => ({
  resolveMarketplaceAdapter: () => ({
    adapter: {
      platform: 'shopify',
      mode: 'live',
      createListing: createListingMock,
    } as unknown as MarketplaceAdapter,
  }),
}));

vi.mock('@/src/lib/marketplaces/syncQueue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/lib/marketplaces/syncQueue')>();
  return {
    ...actual,
    runSyncJobsWithBoundedConcurrency: async (
      jobs: MarketplaceSyncQueueItem[],
      fn: (job: MarketplaceSyncQueueItem) => Promise<unknown>,
    ) => {
      for (const item of jobs) await fn(item);
    },
    processSyncQueueItem: async (queueJob: MarketplaceSyncQueueItem, adapter: MarketplaceAdapter) => {
      await adapter.createListing({
        title: String(queueJob.payload.title ?? ''),
        description: String(queueJob.payload.description ?? ''),
        price: Number(queueJob.payload.price ?? 0),
        quantity: Number(queueJob.payload.quantity ?? 0),
        sku: String(queueJob.payload.sku ?? ''),
        condition: String(queueJob.payload.condition ?? 'NM'),
        imageUrl: typeof queueJob.payload.imageUrl === 'string' ? queueJob.payload.imageUrl : undefined,
      } as never);
      return {
        ...queueJob,
        status: 'succeeded' as const,
        attempts: 1,
        next_attempt_at: '2026-12-31T12:00:00.000Z',
        last_error: null,
      };
    },
  };
});

import handler from '../../server-api/marketplaces/sync-worker';

function makeReqRes() {
  const req = {
    method: 'POST',
    headers: {authorization: 'Bearer test'},
    body: {orgId: 'org-1'},
  } as unknown as Request;
  let statusCode = 200;
  let jsonBody: unknown = null;
  const res = {
    status: (code: number) => {
      statusCode = code;
      return res;
    },
    json: (body: unknown) => {
      jsonBody = body;
      return res;
    },
  } as unknown as Response;
  return {req, res, getStatus: () => statusCode, getBody: () => jsonBody};
}

describe('marketplace sync-worker fresh signed image URLs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queueUpdates.length = 0;
    fakeSupabase = makeSupabase();
  });

  it('re-signs expired Supabase Storage URLs before calling the Shopify adapter', async () => {
    const {req, res, getStatus} = makeReqRes();
    await handler(req, res);

    expect(getStatus()).toBe(200);
    expect(createSignedUrlMock).toHaveBeenCalledWith(
      'card-photos',
      'org-1/card-1.webp',
      3600,
    );
    expect(createListingMock).toHaveBeenCalledTimes(1);
    const listingInput = createListingMock.mock.calls[0]?.[0] as {imageUrl?: string};
    expect(listingInput.imageUrl).toBe(
      'https://project.supabase.co/storage/v1/object/sign/card-photos/org-1/card-1.webp?token=fresh-token',
    );
    expect(listingInput.imageUrl).not.toContain('expired-token');
  });

  it('releases stale processing jobs back to queued before claiming work', async () => {
    const {req, res} = makeReqRes();
    await handler(req, res);

    const releaseUpdate = queueUpdates.find(
      (update) => update.status === 'queued' && update.claimed_at === null,
    );
    expect(releaseUpdate).toBeTruthy();
    expect(releaseUpdate?.claimed_by).toBeNull();
    expect(fakeSupabase.rpc).toHaveBeenCalledWith('claim_marketplace_sync_jobs', expect.any(Object));
  });

  it('falls back to catalog_image_url when re-signing fails', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    (fakeSupabase.storage as {from: (bucket: string) => unknown}).from = (bucket: string) => ({
      createSignedUrl: async (path: string, expiresIn: number) => {
        void createSignedUrlMock(bucket, path, expiresIn);
        return {data: null, error: {message: `${bucket} sign failed`}};
      },
    });

    const {req, res} = makeReqRes();
    await handler(req, res);

    expect(createListingMock).toHaveBeenCalledTimes(1);
    const listingInput = createListingMock.mock.calls[0]?.[0] as {imageUrl?: string};
    expect(listingInput.imageUrl).toBe('https://cdn.example.com/cards/card-1.jpg');
    expect(consoleWarn).toHaveBeenCalled();
    consoleWarn.mockRestore();
  });
});

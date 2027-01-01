import type {Request, Response} from 'express';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {EbayAdapter, ShopifyAdapter} from '@/src/lib/marketplaces/adapters';
import {optimizeListingTitle} from '@/src/lib/marketplaces/titleOptimizer';
import type {MarketplaceAdapter} from '@/src/lib/marketplaces/types';
import type {MarketplaceSyncQueueItem} from '@/src/types/domain';

process.env.SUPABASE_URL = '';
process.env.VITE_SUPABASE_URL = '';

const currentPlatform: {value: 'shopify' | 'ebay'} = {value: 'shopify'};
const queueUpdates: Array<{payload: Record<string, unknown>}> = [];
const staleState: {
  status: string;
  filters: Array<[string, string, unknown]>;
  releasePayload: Record<string, unknown> | null;
} = {status: 'queued', filters: [], releasePayload: null};

const createListingMock = vi.fn(async (..._args: unknown[]) => ({
  externalListingId: `${currentPlatform.value.toUpperCase()}-123`,
  mode: 'live' as const,
}));
const createSignedUrlMock = vi.fn(
  async (
    bucket: string,
    path: string,
    expiresIn: number,
  ): Promise<{
    data: {signedUrl?: string | null} | null;
    error: {message?: string} | null;
    expiresIn: number;
  }> => ({
    data: {
      signedUrl: `https://project.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=fresh-token`,
    },
    error: null,
    expiresIn,
  }),
);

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

function makeJob(platform: 'shopify' | 'ebay' = 'shopify'): MarketplaceSyncQueueItem {
  return {
    id: 'job-1',
    org_id: 'org-1',
    connection_id: 'conn-1',
    listing_id: 'lst-1',
    platform,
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
}

function makeSyncSupabase(job: MarketplaceSyncQueueItem) {
  const from = (table: string) => {
    let op: 'select' | 'update' = 'select';
    let updatePayload: Record<string, unknown> = {};
    let filters: Array<[string, string, unknown]> = [];
    const builder: Record<string, unknown> = {
      select: () => builder,
      update: (payload: Record<string, unknown>) => {
        op = 'update';
        updatePayload = payload;
        filters = [];
        return builder;
      },
      eq: (column: string, value: unknown) => {
        filters.push(['eq', column, value]);
        return builder;
      },
      lt: (column: string, value: unknown) => {
        filters.push(['lt', column, value]);
        return builder;
      },
      in: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => {
        if (table === 'inventory_items') return {data: inventoryItem, error: null};
        return {data: null, error: null};
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
        let value: unknown = {data: null, error: null};
        if (op === 'update' && table === 'marketplace_sync_queue') {
          queueUpdates.push({payload: updatePayload});
          if (updatePayload.status === 'queued' && updatePayload.claimed_at === null) {
            staleState.filters = filters;
            staleState.releasePayload = updatePayload;
            staleState.status = 'queued';
          }
        } else if (op === 'select' && table === 'organizations') {
          value = {data: [{id: 'org-1', settings: {}}], error: null};
        } else if (op === 'select' && table === 'marketplace_connections') {
          value = {
            data: [
              {
                id: 'conn-1',
                org_id: 'org-1',
                platform: job.platform,
                account_label: `${job.platform}.example.com`,
                external_store_id: `${job.platform}.example.com`,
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
    rpc: vi.fn(async (name: string) => {
      if (name !== 'claim_marketplace_sync_jobs') return {data: null, error: null};
      if (staleState.status !== 'queued' && staleState.status !== 'retrying') {
        return {data: [], error: null};
      }
      staleState.status = 'processing';
      return {data: [job], error: null};
    }),
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: (path: string, expiresIn: number) =>
          createSignedUrlMock(bucket, path, expiresIn),
      }),
    },
  };
}

let fakeSupabase = makeSyncSupabase(makeJob());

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
      platform: currentPlatform.value,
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

import syncWorkerHandler from '../../server-api/marketplaces/sync-worker';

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
  return {req, res, getStatus: () => statusCode, getBody: () => jsonBody as Record<string, unknown>};
}

describe('marketplace sync-worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queueUpdates.length = 0;
    currentPlatform.value = 'shopify';
    staleState.status = 'queued';
    staleState.filters = [];
    staleState.releasePayload = null;
    createListingMock.mockImplementation(async () => ({
      externalListingId: `${currentPlatform.value.toUpperCase()}-123`,
      mode: 'live' as const,
    }));
    createSignedUrlMock.mockImplementation(async (bucket: string, path: string, expiresIn: number) => ({
      data: {
        signedUrl: `https://project.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=fresh-token`,
      },
      error: null as {message: string} | null,
      expiresIn,
    }));
    fakeSupabase = makeSyncSupabase(makeJob());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['shopify', 'ebay'] as const)(
    're-signs an expired Supabase Storage URL before calling the %s adapter',
    async (platform) => {
      currentPlatform.value = platform;
      const job = makeJob(platform);
      fakeSupabase = makeSyncSupabase(job);
      staleState.status = 'queued';

      const {req, res, getStatus} = makeReqRes();
      await syncWorkerHandler(req, res);

      expect(getStatus()).toBe(200);
      expect(createSignedUrlMock).toHaveBeenCalledWith(
        'card-photos',
        'org-1/card-1.webp',
        3600,
      );
      expect(createListingMock).toHaveBeenCalledTimes(1);
      const input = createListingMock.mock.calls[0]?.[0] as {imageUrl?: string};
      expect(input.imageUrl).toBe(
        'https://project.supabase.co/storage/v1/object/sign/card-photos/org-1/card-1.webp?token=fresh-token',
      );
      expect(input.imageUrl).not.toContain('expired-token');
    },
  );

  it.each(['shopify', 'ebay'] as const)(
    'falls back to catalog_image_url when re-signing fails for the %s adapter',
    async (platform) => {
      const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      currentPlatform.value = platform;
      const job = makeJob(platform);
      fakeSupabase = makeSyncSupabase(job);
      staleState.status = 'queued';
      createSignedUrlMock.mockImplementation(async () => ({
        data: null,
        error: {message: 'sign failed'},
        expiresIn: 3600,
      }));

      const {req, res, getStatus} = makeReqRes();
      await syncWorkerHandler(req, res);

      expect(getStatus()).toBe(200);
      expect(createListingMock).toHaveBeenCalledTimes(1);
      const input = createListingMock.mock.calls[0]?.[0] as {imageUrl?: string};
      expect(input.imageUrl).toBe('https://cdn.example.com/cards/card-1.jpg');
      expect(input.imageUrl).not.toContain('expired-token');
      expect(consoleWarn).toHaveBeenCalled();
      consoleWarn.mockRestore();
    },
  );

  it('releases processing jobs older than 5 minutes back to queued and claims them on the next run', async () => {
    staleState.status = 'processing';
    const {req, res, getStatus, getBody} = makeReqRes();
    const before = Date.now();
    await syncWorkerHandler(req, res);
    const after = Date.now();

    const staleThreshold = staleState.filters.find(
      (entry) => entry[0] === 'lt' && entry[1] === 'claimed_at',
    )?.[2];
    expect(typeof staleThreshold).toBe('string');
    const thresholdMs = Date.parse(String(staleThreshold));
    expect(thresholdMs).toBeGreaterThanOrEqual(before - 5 * 60 * 1000 - 1000);
    expect(thresholdMs).toBeLessThanOrEqual(after - 5 * 60 * 1000 + 1000);
    expect(
      staleState.filters.some(
        (entry) => entry[0] === 'eq' && entry[1] === 'status' && entry[2] === 'processing',
      ),
    ).toBe(true);
    expect(staleState.releasePayload).toMatchObject({
      status: 'queued',
      claimed_by: null,
      claimed_at: null,
    });
    expect(fakeSupabase.rpc).toHaveBeenCalledWith('claim_marketplace_sync_jobs', expect.any(Object));
    expect(createListingMock).toHaveBeenCalledTimes(1);
    expect(getStatus()).toBe(200);
    expect(getBody().processed).toBe(1);
  });
});

function shopifyJson(data: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => ({data}),
  };
}

function shopifyOperation(init?: RequestInit): string {
  const body = String(init?.body ?? '');
  const query = (JSON.parse(body) as {query?: string}).query ?? '';
  return query.match(/(?:query|mutation)\s+([A-Za-z0-9_]+)/)?.[1] ?? '';
}

function shopifyVariables(init?: RequestInit): Record<string, unknown> {
  try {
    return (
      (JSON.parse(String(init?.body ?? '{}')) as {variables?: Record<string, unknown>}).variables ??
      {}
    );
  } catch {
    return {};
  }
}

const TAXONOMY_ATTRS = [
  {id: 'attr-1', name: 'Condition'},
  {id: 'attr-2', name: 'Finish'},
  {id: 'attr-3', name: 'Game'},
];

function makeShopifyFetch(options?: {
  existingProduct?: {
    id: string;
    variantId: string;
    inventoryItemId: string;
    featuredMediaId?: string | null;
  };
}) {
  let productSeq = 0;
  const counts: Record<string, number> = {};
  const productInputs: Array<Record<string, unknown>> = [];
  const productUpdateInputs: Array<Record<string, unknown>> = [];
  const mediaInputs: unknown[] = [];
  const metafieldBodies: string[] = [];
  const categoryMetafieldBodies: string[] = [];

  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const op = shopifyOperation(init);
    counts[op] = (counts[op] ?? 0) + 1;
    const variables = shopifyVariables(init);

    if (op === 'FindProductBySku') {
      if (options?.existingProduct) {
        const query = String((variables.query as string) ?? '');
        const sku = query.replace(/^sku:/, '').replace(/^"|"$/g, '');
        const existing = options.existingProduct;
        return shopifyJson({
          products: {
            nodes: [
              {
                id: existing.id,
                handle: 'existing-product',
                onlineStoreUrl: 'https://shop.example/products/existing-product',
                featuredMedia: existing.featuredMediaId ? {id: existing.featuredMediaId} : null,
                variants: {
                  nodes: [
                    {
                      id: existing.variantId,
                      sku,
                      inventoryItem: {id: existing.inventoryItemId},
                    },
                  ],
                },
              },
            ],
          },
        });
      }
      return shopifyJson({products: {nodes: []}});
    }
    if (op === 'SearchTaxonomyCategories') {
      return shopifyJson({
        taxonomy: {
          categories: {
            edges: [
              {
                node: {
                  id: 'gid://shopify/TaxonomyCategory/tcg',
                  name: 'Collectible Trading Cards',
                  fullName:
                    'Arts & Entertainment > Hobbies & Creative Arts > Collectibles > Collectible Trading Cards',
                  level: 3,
                  isLeaf: true,
                  parentId: 'gid://shopify/TaxonomyCategory/collectibles',
                },
              },
            ],
          },
        },
      });
    }
    if (op === 'TaxonomyCategoryAttributes') {
      return shopifyJson({
        taxonomy: {
          categories: {
            edges: [
              {
                node: {
                  id: 'gid://shopify/TaxonomyCategory/tcg',
                  attributes: {nodes: TAXONOMY_ATTRS},
                },
              },
            ],
          },
        },
      });
    }
    if (op === 'ShopifyCategoryMetafieldDefinitions') {
      return shopifyJson({
        metafieldDefinitions: {
          nodes: [
            {key: 'condition', type: {name: 'list.metaobject_reference'}},
            {key: 'finish', type: {name: 'metaobject_reference'}},
            {key: 'game', type: {name: 'metaobject_reference'}},
          ],
        },
      });
    }
    if (op === 'UpsertShopifyMetaobject') {
      const handle = variables.handle as {type?: string; handle?: string} | undefined;
      return shopifyJson({
        metaobjectUpsert: {
          metaobject: {
            id: `gid://shopify/Metaobject/${productSeq}-${handle?.handle ?? 'x'}`,
            handle: handle?.handle ?? 'x',
            type: handle?.type ?? 'x',
          },
          userErrors: [],
        },
      });
    }
    if (op === 'SetDeckLedgerMetafields') {
      metafieldBodies.push(String(init?.body ?? ''));
      return shopifyJson({metafieldsSet: {userErrors: []}});
    }
    if (op === 'SetShopifyCategoryMetafields') {
      categoryMetafieldBodies.push(String(init?.body ?? ''));
      return shopifyJson({metafieldsSet: {userErrors: []}});
    }
    if (op === 'ProductCreate') {
      productSeq += 1;
      productInputs.push((variables.product as Record<string, unknown>) ?? {});
      mediaInputs.push(variables.media);
      return shopifyJson({
        productCreate: {
          product: {
            id: `gid://shopify/Product/${productSeq}`,
            variants: {
              nodes: [
                {
                  id: `gid://shopify/ProductVariant/${productSeq}`,
                  inventoryItem: {id: `gid://shopify/InventoryItem/${productSeq}`},
                },
              ],
            },
          },
          userErrors: [],
        },
      });
    }
    if (op === 'ProductUpdate') {
      const product = variables.product as Record<string, unknown> & {id: string};
      productUpdateInputs.push(product);
      mediaInputs.push(variables.media);
      const existing = options?.existingProduct;
      return shopifyJson({
        productUpdate: {
          product: {
            id: existing?.id ?? product.id,
            variants: {
              nodes: [
                {
                  id: existing?.variantId ?? 'gid://shopify/ProductVariant/9',
                  inventoryItem: {
                    id: existing?.inventoryItemId ?? 'gid://shopify/InventoryItem/9',
                  },
                },
              ],
            },
          },
          userErrors: [],
        },
      });
    }
    if (op === 'ProductVariant') {
      return shopifyJson({
        product: {
          variants: {
            nodes: [
              {
                id: `gid://shopify/ProductVariant/${productSeq}`,
                inventoryItem: {id: `gid://shopify/InventoryItem/${productSeq}`},
              },
            ],
          },
        },
      });
    }
    if (op === 'VariantUpdate' || op === 'ProductVariantsBulkUpdate') {
      const existing = options?.existingProduct;
      const variantInputs = variables.variants as Array<{id: string}> | undefined;
      return shopifyJson({
        productVariantsBulkUpdate: {
          productVariants: [
            {
              id: existing?.variantId ?? variantInputs?.[0]?.id ?? `gid://shopify/ProductVariant/${productSeq}`,
              inventoryItem: {
                id: existing?.inventoryItemId ?? `gid://shopify/InventoryItem/${productSeq}`,
              },
            },
          ],
          userErrors: [],
        },
      });
    }
    if (op === 'Locations') {
      return shopifyJson({locations: {nodes: [{id: 'gid://shopify/Location/1'}]}});
    }
    if (op === 'InventorySetQuantities') {
      return shopifyJson({
        inventorySetQuantities: {
          inventoryAdjustmentGroup: {createdAt: '2027-01-01T00:00:00Z'},
          userErrors: [],
        },
      });
    }
    if (op === 'Publications') {
      return shopifyJson({
        publications: {
          nodes: [{id: 'gid://shopify/Publication/1', name: 'Online Store', channels: {nodes: []}}],
        },
      });
    }
    if (op === 'PublishProduct') {
      return shopifyJson({publishablePublish: {userErrors: []}});
    }
    throw new Error(`Unexpected Shopify operation: ${op}`);
  });

  return {
    fetchMock,
    counts,
    productInputs,
    productUpdateInputs,
    mediaInputs,
    metafieldBodies,
    categoryMetafieldBodies,
  };
}

const shopifyBaseInput = {
  inventoryItemId: 'inv-1',
  sku: 'PKM-TCG-001',
  title: 'Mega Dragonite ex #091',
  description: '<p>Near Mint card</p>',
  price: 25,
  quantity: 1,
  condition: 'NM',
  itemAttributes: {
    title: 'Mega Dragonite ex',
    cardName: 'Mega Dragonite ex',
    setName: 'Mega Evolution',
    cardNumber: '091',
    sku: 'PKM-TCG-001',
    game: 'Pokemon',
    condition: 'NM',
    finish: 'holo',
    rarity: 'Illustration Rare',
  },
};

function makeShopifyAdapter(settings?: Record<string, unknown>) {
  return new ShopifyAdapter({
    accessToken: 'shpat_test',
    externalStoreId: 'lighthouse-tcg.myshopify.com',
    apiVersion: '2026-10',
    settings: {
      shopifyTaxonomyEnabled: false,
      ...settings,
    },
  });
}

describe('Shopify 2026-10 adapter guards', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reuses an existing SKU-matched product on retry with zero duplicate products', async () => {
    const mock = makeShopifyFetch({
      existingProduct: {
        id: 'gid://shopify/Product/777',
        variantId: 'gid://shopify/ProductVariant/777',
        inventoryItemId: 'gid://shopify/InventoryItem/777',
        featuredMediaId: null,
      },
    });
    vi.stubGlobal('fetch', mock.fetchMock);
    const adapter = makeShopifyAdapter();

    const first = await adapter.createListing(shopifyBaseInput);
    const second = await adapter.createListing(shopifyBaseInput);

    expect(first.externalListingId).toBe('gid://shopify/Product/777');
    expect(second.externalListingId).toBe('gid://shopify/Product/777');
    expect(mock.counts.FindProductBySku).toBe(2);
    expect(mock.counts.ProductCreate).toBeUndefined();
    expect(mock.counts.ProductUpdate).toBe(2);
    expect(mock.productInputs).toHaveLength(0);
    expect(mock.productUpdateInputs.every((product) => product.id === 'gid://shopify/Product/777')).toBe(
      true,
    );
  });

  it('attaches the resolved image URL through CreateMediaInput', async () => {
    const mock = makeShopifyFetch();
    vi.stubGlobal('fetch', mock.fetchMock);
    const adapter = makeShopifyAdapter();
    const imageUrl = 'https://cdn.example.com/cards/dragonite.jpg';

    await adapter.createListing({...shopifyBaseInput, imageUrl});

    expect(mock.mediaInputs[0]).toEqual([
      {
        originalSource: imageUrl,
        mediaContentType: 'IMAGE',
        alt: shopifyBaseInput.title,
      },
    ]);
  });

  it('applies native Trading Cards taxonomy and metaobjects when scopes allow', async () => {
    const mock = makeShopifyFetch();
    vi.stubGlobal('fetch', mock.fetchMock);
    const adapter = makeShopifyAdapter({
      shopifyTaxonomyEnabled: true,
      grantedScopes: ['read_products', 'write_products', 'read_metaobjects', 'write_metaobjects'],
    });

    await adapter.createListing(shopifyBaseInput);

    expect(mock.productInputs[0].category).toBe('gid://shopify/TaxonomyCategory/tcg');
    expect(mock.counts.SearchTaxonomyCategories).toBe(1);
    expect(mock.counts.UpsertShopifyMetaobject).toBeGreaterThan(0);
    expect(mock.counts.SetShopifyCategoryMetafields).toBe(1);
    expect(mock.categoryMetafieldBodies[0]).toContain('"namespace":"shopify"');
  });

  it('defaults lot productType to Trading Card Lot and sets deckledger.lot_card_count', async () => {
    const mock = makeShopifyFetch();
    vi.stubGlobal('fetch', mock.fetchMock);
    const adapter = makeShopifyAdapter();

    await adapter.createListing({
      ...shopifyBaseInput,
      title: '25x Pokemon Surging Sparks Holo Lot NM/LP',
      itemAttributes: {
        ...shopifyBaseInput.itemAttributes,
        itemType: 'lot',
        lotCardCount: 25,
      },
    });

    expect(mock.productInputs[0].productType).toBe('Trading Card Lot');
    expect(mock.metafieldBodies[0]).toContain('lot_card_count');
    expect(mock.metafieldBodies[0]).toContain('"value":"25"');
  });
});

function makeEbayFetch() {
  const captured: {
    inventory: {product?: {title?: string; aspects?: Record<string, string[]>}} | null;
    offer: Record<string, unknown> | null;
  } = {inventory: null, offer: null};
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.includes('/inventory_item/') && method === 'PUT') {
      captured.inventory = JSON.parse(String(init?.body ?? '{}')) as typeof captured.inventory;
      return new Response(null, {status: 204});
    }
    if (url.includes('/sell/inventory/v1/offer?')) {
      return new Response(JSON.stringify({offers: []}), {status: 200});
    }
    if (url.endsWith('/sell/inventory/v1/offer') && method === 'POST') {
      captured.offer = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({offerId: 'offer-1'}), {status: 201});
    }
    if (url.includes('/offer/offer-1/publish')) {
      return new Response(JSON.stringify({listingId: 'listing-1'}), {status: 200});
    }
    return new Response('', {status: 404});
  });
  return {fetchMock, captured};
}

function makeEbayAdapter() {
  return new EbayAdapter({
    accessToken: 'ebay-token',
    externalStoreId: 'store-1',
    settings: {
      fulfillmentPolicyId: 'ful-live-1',
      paymentPolicyId: 'pay-live-1',
      returnPolicyId: 'ret-live-1',
      marketplaceSite: 'ebay.ca',
    } as never,
  });
}

const ebayBaseInput = {
  inventoryItemId: 'inv-1',
  sku: 'PKM-001',
  title: 'Pikachu ex',
  description: '<p>Near Mint</p>',
  price: 25,
  quantity: 1,
  condition: 'NM',
  imageUrl: 'https://cdn.example.com/pikachu.jpg',
  itemAttributes: {
    title: 'Pikachu ex',
    game: 'Pokemon',
    condition: 'NM',
    finish: 'normal',
    itemType: 'single',
  },
};

describe('eBay adapter guards', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('trims long titles to 80 characters or fewer without mid-word cuts', async () => {
    const {fetchMock, captured} = makeEbayFetch();
    vi.stubGlobal('fetch', fetchMock);
    const adapter = makeEbayAdapter();
    const longTitle =
      'Alpha Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar';
    expect(longTitle.length).toBeGreaterThan(80);

    await adapter.createListing({
      ...ebayBaseInput,
      title: longTitle,
      platformAttributes: {game: 'Pokemon'},
    });

    const title = captured.inventory?.product?.title ?? '';
    expect(title.length).toBeLessThanOrEqual(80);
    expect(title.length).toBeGreaterThan(10);
    const originalWords = longTitle.split(' ');
    const allowedExtra = new Set(['NM', 'Pokemon']);
    for (const word of title.split(' ')) {
      expect(originalWords.includes(word) || allowedExtra.has(word)).toBe(true);
    }
  });

  it('omits a normal (non-foil) finish token from the eBay listing title', async () => {
    const {fetchMock, captured} = makeEbayFetch();
    vi.stubGlobal('fetch', fetchMock);
    const adapter = makeEbayAdapter();
    const generated = optimizeListingTitle({
      cardName: 'Pikachu ex',
      finish: 'normal',
      condition: 'NM',
      game: 'Pokemon',
    }).title;

    await adapter.createListing({
      ...ebayBaseInput,
      title: generated,
      itemAttributes: {...ebayBaseInput.itemAttributes, finish: 'normal'},
    });

    const title = captured.inventory?.product?.title ?? '';
    expect(title).toContain('Pikachu ex');
    expect(title).not.toMatch(/non[\s-]?foil|normal/i);
  });

  it('routes lots to Mixed Card Lots and sets Number of Cards', async () => {
    const {fetchMock, captured} = makeEbayFetch();
    vi.stubGlobal('fetch', fetchMock);
    const adapter = makeEbayAdapter();

    await adapter.createListing({
      ...ebayBaseInput,
      sku: 'LOT-ABC12345',
      title: '25x Pokemon Lot NM/LP',
      itemAttributes: {
        ...ebayBaseInput.itemAttributes,
        itemType: 'lot',
        lotCardCount: 25,
      },
    });

    expect(captured.offer?.categoryId).toBe('183455');
    expect(captured.inventory?.product?.aspects?.['Number of Cards']).toEqual(['25']);
  });
});

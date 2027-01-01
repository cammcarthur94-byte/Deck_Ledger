import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ShopifyAdapter} from '@/src/lib/marketplaces/adapters';

function jsonResponse(data: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => ({data}),
  };
}

function opName(init?: RequestInit): string {
  const body = String(init?.body ?? '');
  const query = (JSON.parse(body) as {query?: string}).query ?? '';
  return query.match(/(?:query|mutation)\s+([A-Za-z0-9_]+)/)?.[1] ?? '';
}

function createTaxonomyFetchMock(options?: {denyMetaobjects?: boolean}) {
  let productSeq = 0;
  const counts: Record<string, number> = {};
  const productInputs: Array<Record<string, unknown>> = [];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const op = opName(init);
    counts[op] = (counts[op] ?? 0) + 1;
    if (op === 'SearchTaxonomyCategories') {
      return jsonResponse({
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
      return jsonResponse({
        taxonomy: {
          categories: {
            edges: [
              {
                node: {
                  id: 'gid://shopify/TaxonomyCategory/tcg',
                  attributes: {
                    nodes: [
                      {id: 'attr-1', name: 'Condition'},
                      {id: 'attr-2', name: 'Finish'},
                      {id: 'attr-3', name: 'Grading'},
                      {id: 'attr-4', name: 'Rarity'},
                      {id: 'attr-5', name: 'Game'},
                    ],
                  },
                },
              },
            ],
          },
        },
      });
    }
    if (op === 'ShopifyCategoryMetafieldDefinitions') {
      return jsonResponse({
        metafieldDefinitions: {
          nodes: [
            {key: 'condition', type: {name: 'list.metaobject_reference'}},
            {key: 'finish', type: {name: 'metaobject_reference'}},
            {key: 'grading', type: {name: 'metaobject_reference'}},
            {key: 'rarity', type: {name: 'metaobject_reference'}},
            {key: 'game', type: {name: 'metaobject_reference'}},
          ],
        },
      });
    }
    if (op === 'UpsertShopifyMetaobject') {
      if (options?.denyMetaobjects) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            errors: [{message: 'ACCESS_DENIED: read_metaobjects required', extensions: {code: 'ACCESS_DENIED'}}],
          }),
        };
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        variables: {handle: {type: string; handle: string}};
      };
      return jsonResponse({
        metaobjectUpsert: {
          metaobject: {
            id: `gid://shopify/Metaobject/${productSeq}-${body.variables.handle.handle}`,
            handle: body.variables.handle.handle,
            type: body.variables.handle.type,
          },
          userErrors: [],
        },
      });
    }
    if (op === 'SetDeckLedgerMetafields' || op === 'SetShopifyCategoryMetafields') {
      return jsonResponse({metafieldsSet: {userErrors: []}});
    }
    if (op === 'ProductCreate') {
      productSeq += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        variables: {product: Record<string, unknown>};
      };
      productInputs.push(body.variables.product);
      return jsonResponse({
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
    if (op === 'ProductVariant') {
      return jsonResponse({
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
      return jsonResponse({
        productVariantsBulkUpdate: {
          productVariants: [
            {
              id: `gid://shopify/ProductVariant/${productSeq}`,
              inventoryItem: {id: `gid://shopify/InventoryItem/${productSeq}`},
            },
          ],
          userErrors: [],
        },
      });
    }
    if (op === 'Locations') {
      return jsonResponse({locations: {nodes: [{id: 'gid://shopify/Location/1'}]}});
    }
    if (op === 'InventorySetQuantities') {
      return jsonResponse({
        inventorySetQuantities: {
          inventoryAdjustmentGroup: {createdAt: '2027-01-01T00:00:00Z'},
          userErrors: [],
        },
      });
    }
    if (op === 'Publications') {
      return jsonResponse({
        publications: {
          nodes: [{id: 'gid://shopify/Publication/1', name: 'Online Store', channels: {nodes: []}}],
        },
      });
    }
    if (op === 'PublishProduct') {
      return jsonResponse({publishablePublish: {userErrors: []}});
    }
    throw new Error(`Unexpected Shopify operation: ${op}`);
  });
  return {fetchMock, counts, productInputs};
}

const baseInput = {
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
    gradingCompany: 'PSA',
    gradeValue: '10',
  },
};

function createAdapter(settings?: Record<string, unknown>) {
  return new ShopifyAdapter({
    accessToken: 'shpat_test',
    externalStoreId: 'lighthouse-tcg.myshopify.com',
    apiVersion: '2026-10',
    settings: {
      shopifyTaxonomyEnabled: true,
      grantedScopes: [
        'read_products',
        'write_products',
        'read_metaobjects',
        'write_metaobjects',
      ],
      ...settings,
    },
  });
}

describe('Shopify native taxonomy adapter', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('sets Trading Cards category on productCreate and caches taxonomy/metaobjects across publishes', async () => {
    const {fetchMock, counts, productInputs} = createTaxonomyFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createAdapter();

    const first = await adapter.createListing(baseInput);
    const second = await adapter.createListing({...baseInput, sku: 'PKM-TCG-002'});

    expect(first.externalListingId).toBe('gid://shopify/Product/1');
    expect(second.externalListingId).toBe('gid://shopify/Product/2');
    expect(productInputs).toHaveLength(2);
    expect(productInputs[0].category).toBe('gid://shopify/TaxonomyCategory/tcg');
    expect(productInputs[1].category).toBe('gid://shopify/TaxonomyCategory/tcg');
    expect(counts.SearchTaxonomyCategories).toBe(1);
    expect(counts.TaxonomyCategoryAttributes).toBe(1);
    expect(counts.ShopifyCategoryMetafieldDefinitions).toBe(1);
    expect(counts.UpsertShopifyMetaobject).toBe(5);
    expect(counts.SetDeckLedgerMetafields).toBe(2);
    expect(counts.SetShopifyCategoryMetafields).toBe(2);
  });

  it('succeeds non-fatally with a reconnect warning when metaobject scopes return ACCESS_DENIED', async () => {
    const {fetchMock, productInputs} = createTaxonomyFetchMock({denyMetaobjects: true});
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createAdapter();

    const result = await adapter.createListing(baseInput);

    expect(result.externalListingId).toBe('gid://shopify/Product/1');
    expect(productInputs[0].category).toBe('gid://shopify/TaxonomyCategory/tcg');
    const warnings = (result.rawResponse?.taxonomyWarnings as string[]) ?? [];
    expect(warnings.join(' ')).toContain('Reconnect Shopify');
    expect(console.warn).toHaveBeenCalled();
  });

  it('does not call taxonomy or metaobject APIs when native taxonomy is disabled', async () => {
    const {fetchMock, counts, productInputs} = createTaxonomyFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createAdapter({shopifyTaxonomyEnabled: false});

    const result = await adapter.createListing(baseInput);

    expect(result.externalListingId).toBe('gid://shopify/Product/1');
    expect(productInputs[0].category).toBeUndefined();
    expect(counts.SearchTaxonomyCategories).toBeUndefined();
    expect(counts.UpsertShopifyMetaobject).toBeUndefined();
  });
});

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

function variablesOf(init?: RequestInit): Record<string, unknown> {
  try {
    return (JSON.parse(String(init?.body ?? '{}')) as {variables?: Record<string, unknown>})
      .variables ?? {};
  } catch {
    return {};
  }
}

const TAXONOMY_ATTRS = [
  {id: 'attr-1', name: 'Condition'},
  {id: 'attr-2', name: 'Finish'},
  {id: 'attr-3', name: 'Grading'},
  {id: 'attr-4', name: 'Rarity'},
  {id: 'attr-5', name: 'Game'},
];

function createTaxonomyFetchMock(options?: {
  denyMetaobjects?: boolean;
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
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const op = opName(init);
    counts[op] = (counts[op] ?? 0) + 1;
    if (op === 'FindProductBySku') {
      if (options?.existingProduct) {
        const query = String((variablesOf(init).query as string) ?? '');
        const sku = query.replace(/^sku:/, '').replace(/^"|"$/g, '');
        const existing = options.existingProduct;
        return jsonResponse({
          products: {
            nodes: [
              {
                id: existing.id,
                handle: 'existing-product',
                onlineStoreUrl: 'https://shop.example/products/existing-product',
                featuredMedia: existing.featuredMediaId
                  ? {id: existing.featuredMediaId}
                  : null,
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
      return jsonResponse({products: {nodes: []}});
    }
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
              {
                node: {
                  id: 'gid://shopify/TaxonomyCategory/sports',
                  name: 'Sports Trading Cards',
                  fullName:
                    'Arts & Entertainment > Hobbies & Creative Arts > Collectibles > Sports Trading Cards',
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
                  attributes: {nodes: TAXONOMY_ATTRS},
                },
              },
              {
                node: {
                  id: 'gid://shopify/TaxonomyCategory/sports',
                  attributes: {nodes: TAXONOMY_ATTRS},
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
      const body = variablesOf(init) as {handle: {type: string; handle: string}};
      return jsonResponse({
        metaobjectUpsert: {
          metaobject: {
            id: `gid://shopify/Metaobject/${productSeq}-${body.handle.handle}`,
            handle: body.handle.handle,
            type: body.handle.type,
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
      const variables = variablesOf(init) as {
        product: Record<string, unknown>;
        media?: unknown;
      };
      productInputs.push(variables.product);
      mediaInputs.push(variables.media);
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
    if (op === 'ProductUpdate') {
      const variables = variablesOf(init) as {
        product: Record<string, unknown> & {id: string};
        media?: unknown;
      };
      productUpdateInputs.push(variables.product);
      mediaInputs.push(variables.media);
      const existing = options?.existingProduct;
      return jsonResponse({
        productUpdate: {
          product: {
            id: existing?.id ?? variables.product.id,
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
      const variables = variablesOf(init) as {
        productId: string;
        variants: Array<{id: string}>;
      };
      const existing = options?.existingProduct;
      const variantId =
        existing?.variantId ?? variables.variants?.[0]?.id ?? `gid://shopify/ProductVariant/${productSeq}`;
      const inventoryItemId =
        existing?.inventoryItemId ?? `gid://shopify/InventoryItem/${productSeq}`;
      return jsonResponse({
        productVariantsBulkUpdate: {
          productVariants: [{id: variantId, inventoryItem: {id: inventoryItemId}}],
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
  return {fetchMock, counts, productInputs, productUpdateInputs, mediaInputs};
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

  it('attaches the resolved card image to productCreate as media', async () => {
    const {fetchMock, mediaInputs} = createTaxonomyFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createAdapter();

    await adapter.createListing({
      ...baseInput,
      imageUrl: 'https://cdn.example.com/cards/dragonite.jpg',
    });

    expect(mediaInputs[0]).toEqual([
      {
        originalSource: 'https://cdn.example.com/cards/dragonite.jpg',
        mediaContentType: 'IMAGE',
        alt: baseInput.title,
      },
    ]);
  });

  it('reuses an existing SKU-matched product and calls productUpdate instead of productCreate', async () => {
    const {fetchMock, counts, productUpdateInputs, productInputs} = createTaxonomyFetchMock({
      existingProduct: {
        id: 'gid://shopify/Product/777',
        variantId: 'gid://shopify/ProductVariant/777',
        inventoryItemId: 'gid://shopify/InventoryItem/777',
        featuredMediaId: null,
      },
    });
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createAdapter();

    const result = await adapter.createListing({
      ...baseInput,
      imageUrl: 'https://cdn.example.com/cards/dragonite.jpg',
    });

    expect(result.externalListingId).toBe('gid://shopify/Product/777');
    expect(counts.FindProductBySku).toBe(1);
    expect(counts.ProductCreate).toBeUndefined();
    expect(counts.ProductUpdate).toBe(1);
    expect(productInputs).toHaveLength(0);
    expect(productUpdateInputs[0].id).toBe('gid://shopify/Product/777');
    expect(counts.InventorySetQuantities).toBe(1);
    expect(counts.PublishProduct).toBe(1);
  });

  it('caches sports and TCG categories and attributes separately in a mixed batch', async () => {
    const {fetchMock, counts, productInputs} = createTaxonomyFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createAdapter();

    await adapter.createListing(baseInput);
    await adapter.createListing({
      ...baseInput,
      sku: 'BKB-001',
      itemAttributes: {...baseInput.itemAttributes, game: 'Basketball', sku: 'BKB-001'},
    });

    expect(productInputs[0].category).toBe('gid://shopify/TaxonomyCategory/tcg');
    expect(productInputs[1].category).toBe('gid://shopify/TaxonomyCategory/sports');
    expect(counts.SearchTaxonomyCategories).toBe(2);
    expect(counts.TaxonomyCategoryAttributes).toBe(2);
    expect(counts.SetShopifyCategoryMetafields).toBe(2);
  });

  it('succeeds non-fatally with a reconnect warning when metaobject scopes return ACCESS_DENIED', async () => {
    const {fetchMock, counts, productInputs} = createTaxonomyFetchMock({denyMetaobjects: true});
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createAdapter();

    const result = await adapter.createListing(baseInput);

    expect(result.externalListingId).toBe('gid://shopify/Product/1');
    expect(productInputs[0].category).toBe('gid://shopify/TaxonomyCategory/tcg');
    const warnings = (result.rawResponse?.taxonomyWarnings as string[]) ?? [];
    expect(warnings.join(' ')).toContain('Reconnect Shopify');
    expect(console.warn).toHaveBeenCalled();
    expect(counts.InventorySetQuantities).toBe(1);
    expect(counts.PublishProduct).toBe(1);
  });

  it('still sets the category on legacy connections without metaobject scopes', async () => {
    const {fetchMock, counts, productInputs} = createTaxonomyFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createAdapter({grantedScopes: ['read_products', 'write_products']});

    const result = await adapter.createListing(baseInput);

    expect(result.externalListingId).toBe('gid://shopify/Product/1');
    expect(productInputs[0].category).toBe('gid://shopify/TaxonomyCategory/tcg');
    expect(counts.UpsertShopifyMetaobject).toBeUndefined();
    expect(counts.SetShopifyCategoryMetafields).toBeUndefined();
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

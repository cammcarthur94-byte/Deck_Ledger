import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {EbayAdapter} from '@/src/lib/marketplaces/adapters';
import {encryptToken} from '@/src/lib/security/marketplaceCrypto';

const {mockAuthorizeOrgAdminRequest, mockGetServiceSupabase} = vi.hoisted(() => ({
  mockAuthorizeOrgAdminRequest: vi.fn(),
  mockGetServiceSupabase: vi.fn(),
}));

vi.mock('@/src/lib/marketplaces/serverClient', () => ({
  authorizeOrgAdminRequest: mockAuthorizeOrgAdminRequest,
  getServiceSupabase: mockGetServiceSupabase,
}));

import policiesHandler from '@/server-api/marketplaces/ebay/policies';

function createMockRes() {
  const res: {
    statusCode: number;
    body: unknown;
    status: (code: number) => typeof res;
    json: (data: unknown) => typeof res;
  } = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: unknown) {
      this.body = data;
      return this;
    },
  };
  return res;
}

function makePublishFetchSpy() {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/inventory_item/')) return new Response(null, {status: 204});
    if (url.endsWith('/sell/inventory/v1/offer')) {
      return new Response(JSON.stringify({offerId: 'offer-100'}), {status: 201});
    }
    if (url.includes('/offer/offer-100/publish')) {
      return new Response(JSON.stringify({listingId: 'listing-100'}), {status: 200});
    }
    return new Response('', {status: 404});
  });
}
describe('eBay Business & Shipping Policies Sync', () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = {...process.env};

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MARKETPLACE_ENCRYPTION_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.EBAY_CLIENT_ID = 'ebay-client-id';
    process.env.EBAY_CLIENT_SECRET = 'ebay-client-secret';
    mockAuthorizeOrgAdminRequest.mockResolvedValue({ok: true, userId: 'user-1'});
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env = {...originalEnv};
  });

  it('fetches live fulfillment (with shipping summary), payment, and return policies', async () => {
    const updateMock = vi.fn().mockReturnValue({eq: vi.fn().mockResolvedValue({error: null})});
    mockGetServiceSupabase.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: 'conn-1',
                  mode: 'live',
                  encrypted_access_token: encryptToken('live-access-token'),
                  encrypted_refresh_token: encryptToken('live-refresh-token'),
                },
              }),
            }),
          }),
        }),
        update: updateMock,
      }),
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/fulfillment_policy')) {
        return new Response(
          JSON.stringify({
            fulfillmentPolicies: [
              {
                fulfillmentPolicyId: 'ful-123',
                name: 'Canada Post Tracked',
                shippingOptions: [{costType: 'FLAT_RATE', shippingServices: [{freeShipping: false}]}],
              },
            ],
          }),
          {status: 200},
        );
      }
      if (url.includes('/payment_policy')) {
        return new Response(
          JSON.stringify({
            paymentPolicies: [{paymentPolicyId: 'pay-456', name: 'eBay Managed Payments'}],
          }),
          {status: 200},
        );
      }
      return new Response(
        JSON.stringify({
          returnPolicies: [{returnPolicyId: 'ret-789', name: '30 Days Money Back'}],
        }),
        {status: 200},
      );
    }) as typeof fetch;

    const res = createMockRes();
    await policiesHandler(
      {
        method: 'POST',
        headers: {authorization: 'Bearer jwt-token'},
        body: {orgId: 'org-1', marketplaceId: 'EBAY_CA'},
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    const body = res.body as {
      source: string;
      fulfillmentPolicies: Array<{id: string; name: string}>;
      paymentPolicies: Array<{id: string; name: string}>;
      returnPolicies: Array<{id: string; name: string}>;
    };
    expect(body.source).toBe('live_ebay');
    expect(body.fulfillmentPolicies[0]).toEqual({
      id: 'ful-123',
      name: 'Canada Post Tracked (Flat rate)',
    });
    expect(body.paymentPolicies[0]).toEqual({id: 'pay-456', name: 'eBay Managed Payments'});
    expect(body.returnPolicies[0]).toEqual({id: 'ret-789', name: '30 Days Money Back'});
  });

  it('refreshes expired eBay OAuth token on 401 and retries policy sync', async () => {
    const eqMock = vi.fn().mockResolvedValue({error: null});
    const updateMock = vi.fn().mockReturnValue({eq: eqMock});
    mockGetServiceSupabase.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: 'conn-1',
                  mode: 'live',
                  encrypted_access_token: encryptToken('expired-token'),
                  encrypted_refresh_token: encryptToken('valid-refresh-token'),
                },
              }),
            }),
          }),
        }),
        update: updateMock,
      }),
    });

    let callCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/identity/v1/oauth2/token')) {
        return new Response(
          JSON.stringify({access_token: 'fresh-access-token', refresh_token: 'rotated-refresh'}),
          {status: 200},
        );
      }
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (auth === 'Bearer expired-token') {
        return new Response(JSON.stringify({errors: [{message: 'Invalid access token'}]}), {
          status: 401,
        });
      }
      callCount += 1;
      if (url.includes('/fulfillment_policy')) {
        return new Response(
          JSON.stringify({
            fulfillmentPolicies: [{fulfillmentPolicyId: 'ful-fresh', name: 'PWE Free'}],
          }),
          {status: 200},
        );
      }
      if (url.includes('/payment_policy')) {
        return new Response(
          JSON.stringify({paymentPolicies: [{paymentPolicyId: 'pay-fresh', name: 'Immediate'}]}),
          {status: 200},
        );
      }
      return new Response(
        JSON.stringify({returnPolicies: [{returnPolicyId: 'ret-fresh', name: 'No Returns'}]}),
        {status: 200},
      );
    }) as typeof fetch;

    const res = createMockRes();
    await policiesHandler(
      {
        method: 'POST',
        headers: {authorization: 'Bearer jwt-token'},
        body: {orgId: 'org-1', marketplaceId: 'EBAY_US'},
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    expect(callCount).toBe(3);
    expect(updateMock).toHaveBeenCalledTimes(1);
    const body = res.body as {source: string; fulfillmentPolicies: Array<{id: string}>};
    expect(body.source).toBe('live_ebay');
    expect(body.fulfillmentPolicies[0]?.id).toBe('ful-fresh');
  });

  it('returns plain-English reconnect guidance when eBay returns 403', async () => {
    mockGetServiceSupabase.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: 'conn-1',
                  mode: 'live',
                  encrypted_access_token: encryptToken('scope-missing-token'),
                  encrypted_refresh_token: null,
                },
              }),
            }),
          }),
        }),
      }),
    });

    globalThis.fetch = vi.fn(async () => new Response('', {status: 403})) as typeof fetch;

    const res = createMockRes();
    await policiesHandler(
      {
        method: 'POST',
        headers: {authorization: 'Bearer jwt-token'},
        body: {orgId: 'org-1', marketplaceId: 'EBAY_CA'},
      } as never,
      res as never,
    );

    const body = res.body as {source: string; note?: string};
    expect(body.source).toBe('practice_defaults');
    expect(body.note).toContain('Reconnect eBay');
  });

  it('EbayAdapter.createListing creates and publishes an eBay Offer using synced policy IDs', async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/inventory_item/')) {
        return new Response(null, {status: 204});
      }
      if (url.endsWith('/sell/inventory/v1/offer')) {
        return new Response(JSON.stringify({offerId: 'offer-999'}), {status: 201});
      }
      if (url.includes('/offer/offer-999/publish')) {
        return new Response(JSON.stringify({listingId: 'ebay-listing-777'}), {status: 200});
      }
      return new Response('', {status: 404});
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    const adapter = new EbayAdapter({
      accessToken: 'live-token',
      externalStoreId: 'ebay-store',
      settings: {
        fulfillmentPolicyId: 'ful-live-1',
        paymentPolicyId: 'pay-live-1',
        returnPolicyId: 'ret-live-1',
        marketplaceSite: 'ebay.ca',
        defaultCategory: 'ccg_singles',
        merchantLocationKey: 'calgary-shop',
        bestOfferEnabled: true,
      },
    });

    const result = await adapter.createListing({
      inventoryItemId: 'inv-1',
      sku: 'PKM-161',
      title: 'Umbreon ex SIR',
      description: 'Near Mint',
      price: 499.99,
      quantity: 1,
      condition: 'NM',
    });

    expect(result.externalListingId).toBe('ebay-listing-777');
    const offerCall = fetchSpy.mock.calls.find((c) => String(c[0]).endsWith('/sell/inventory/v1/offer'));
    expect(offerCall).toBeDefined();
    const offerBody = JSON.parse(String((offerCall?.[1] as RequestInit).body)) as {
      marketplaceId: string;
      merchantLocationKey: string;
      listingPolicies: {
        fulfillmentPolicyId: string;
        paymentPolicyId: string;
        returnPolicyId: string;
        bestOfferTerms?: {bestOfferEnabled: boolean};
      };
    };
    expect(offerBody.marketplaceId).toBe('EBAY_CA');
    expect(offerBody.merchantLocationKey).toBe('calgary-shop');
    expect(offerBody.listingPolicies).toEqual({
      fulfillmentPolicyId: 'ful-live-1',
      paymentPolicyId: 'pay-live-1',
      returnPolicyId: 'ret-live-1',
      bestOfferTerms: {bestOfferEnabled: true},
    });
  });
  it('uses configured package details and required trading card fields in the inventory item payload', async () => {
    const fetchSpy = makePublishFetchSpy();
    globalThis.fetch = fetchSpy as typeof fetch;
    const adapter = new EbayAdapter({
      accessToken: 'live-token',
      externalStoreId: 'ebay-store',
      settings: {
        fulfillmentPolicyId: 'ful-live-1',
        paymentPolicyId: 'pay-live-1',
        returnPolicyId: 'ret-live-1',
        marketplaceSite: 'ebay.ca',
        defaultCategory: 'ccg_singles',
        merchantLocationKey: 'main-shop',
        bestOfferEnabled: false,
        packageType: 'MAILING_BOX',
        packageWeightValue: 7.5,
        packageWeightUnit: 'POUND',
        packageLength: 11,
        packageWidth: 8,
        packageHeight: 3,
        packageDimensionUnit: 'CENTIMETER',
      },
    });
    await adapter.createListing({
      inventoryItemId: 'inv-1',
      sku: 'PKM-161',
      title: 'Umbreon ex SIR',
      description: 'Near Mint Pokémon card',
      price: 499.99,
      quantity: 1,
      condition: 'NM',
      tags: ['Pokémon'],
    });
    const itemCall = fetchSpy.mock.calls.find((c) => String(c[0]).includes('/inventory_item/'));
    expect(itemCall).toBeDefined();
    const body = JSON.parse(String((itemCall?.[1] as RequestInit).body)) as {
      packageWeightAndSize: unknown;
      product: {aspects: unknown};
      condition: string;
      conditionDescriptors: unknown;
    };
    expect(body.packageWeightAndSize).toEqual({
      packageType: 'MAILING_BOX',
      dimensions: {length: 11, width: 8, height: 3, unit: 'CENTIMETER'},
      weight: {value: 7.5, unit: 'POUND'},
    });
    expect(body.product.aspects).toEqual({Game: ['Pokémon TCG']});
    expect(body.condition).toBe('USED_VERY_GOOD');
    expect(body.conditionDescriptors).toEqual([{name: '40001', values: ['400010']}]);
  });

  it('maps Card Condition descriptors for CCG and sports card categories', async () => {
    const fetchSpy = makePublishFetchSpy();
    globalThis.fetch = fetchSpy as typeof fetch;
    const cases = [
      {category: 'ccg_singles', condition: 'LP', expected: '400015'},
      {category: 'sports_cards', condition: 'MP', expected: '400012'},
    ] as const;
    for (const testCase of cases) {
      const adapter = new EbayAdapter({
        accessToken: 'live-token',
        externalStoreId: 'ebay-store',
        settings: {
          fulfillmentPolicyId: 'ful-live-1',
          paymentPolicyId: 'pay-live-1',
          returnPolicyId: 'ret-live-1',
          marketplaceSite: 'ebay.ca',
          defaultCategory: testCase.category,
          merchantLocationKey: 'main-shop',
        },
      });
      await adapter.createListing({
        inventoryItemId: 'inv-1',
        sku: 'MAG-1',
        title: 'Lightning Bolt',
        description: 'Magic: The Gathering card',
        price: 9.99,
        quantity: 1,
        condition: testCase.condition,
        tags: ['Magic: The Gathering'],
      });
    }
    const bodies = fetchSpy.mock.calls
      .filter((c) => String(c[0]).includes('/inventory_item/'))
      .map((c) => JSON.parse(String((c[1] as RequestInit).body)) as {
        product: {aspects: unknown};
        conditionDescriptors: unknown;
      });
    expect(bodies.map((b) => b.conditionDescriptors)).toEqual([
      [{name: '40001', values: ['400015']}],
      [{name: '40001', values: ['400012']}],
    ]);
    expect(bodies.map((b) => b.product.aspects)).toEqual([
      {Game: ['Magic: The Gathering']},
      {Game: ['Magic: The Gathering']},
    ]);
  });
});

import type {Request, Response} from 'express';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ShopifyAdapter} from '@/src/lib/marketplaces/adapters';

const mockAuthorizeOrgAdminRequest = vi.fn();
const mockGetServiceSupabase = vi.fn();

vi.mock('../../src/lib/marketplaces/serverClient', () => ({
  authorizeOrgAdminRequest: (...args: unknown[]) => mockAuthorizeOrgAdminRequest(...args),
  getServiceSupabase: (...args: unknown[]) => mockGetServiceSupabase(...args),
}));

function createMockRes() {
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
    send(payload: unknown) {
      body = payload;
      return res;
    },
    redirect(code: number, url: string) {
      statusCode = code;
      body = {redirect: url};
      return res;
    },
    setHeader() {
      return res;
    },
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe('Shopify OAuth scopes and 403 diagnostics', () => {
  const prevAppUrl = process.env.APP_URL;
  const prevShopifyClientId = process.env.SHOPIFY_CLIENT_ID;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.APP_URL = 'https://app.deckledger.com';
    process.env.SHOPIFY_CLIENT_ID = 'test-shopify-client-id';
    mockGetServiceSupabase.mockReturnValue({});
    mockAuthorizeOrgAdminRequest.mockResolvedValue({ok: true, userId: 'user-1'});
  });

  afterEach(() => {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevShopifyClientId === undefined) delete process.env.SHOPIFY_CLIENT_ID;
    else process.env.SHOPIFY_CLIENT_ID = prevShopifyClientId;
    vi.unstubAllGlobals();
  });

  it('requests read_locations without restricted read_orders for Shopify OAuth', async () => {
    const {default: connectHandler} = await import('../../server-api/marketplaces/oauth/connect');
    const mockRes = createMockRes();

    await connectHandler(
      {
        method: 'POST',
        query: {},
        body: {
          platform: 'shopify',
          orgId: '00000000-0000-0000-0000-000000000001',
          shopDomain: 'my-shop.myshopify.com',
        },
        headers: {authorization: 'Bearer test-token'},
      } as unknown as Request,
      mockRes.res,
    );

    expect(mockRes.getStatus()).toBe(200);
    const {authorizeUrl} = mockRes.getBody() as {authorizeUrl: string};
    const url = new URL(authorizeUrl);
    expect(url.hostname).toBe('my-shop.myshopify.com');
    const scopes = (url.searchParams.get('scope') ?? '').split(',');
    expect(scopes).toEqual([
      'read_products',
      'write_products',
      'read_inventory',
      'write_inventory',
      'read_locations',
      'read_publications',
      'write_publications',
    ]);
    expect(scopes).not.toContain('read_orders');
  });

  it('includes operation name, endpoint path, and truncated body in Shopify 403 errors', async () => {
    const longBody = `{"errors":"Missing required scope read_locations"} ${'x'.repeat(400)} TAIL_MARKER`;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      text: async () => longBody,
    });
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new ShopifyAdapter({
      accessToken: 'shpat_secret_test_token',
      externalStoreId: 'my-shop.myshopify.com',
      apiVersion: '2026-10',
    });
    const health = await adapter.verifyConnection();

    expect(health.ok).toBe(false);
    expect(health.message).toContain('AUTH_ERROR: Shopify returned HTTP 403');
    expect(health.message).toContain('on VerifyShop');
    expect(health.message).toContain('/admin/api/2026-10/graphql.json');
    expect(health.message).toContain('Missing required scope read_locations');
    expect(health.message).not.toContain('TAIL_MARKER');
    expect(health.message).not.toContain('shpat_secret_test_token');
  });
});

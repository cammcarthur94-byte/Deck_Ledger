import type {Request, Response} from 'express';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ShopifyAdapter} from '@/src/lib/marketplaces/adapters';
import {resolveMarketplaceAdapter, type ServerConnectionRecord} from '@/src/lib/marketplaces/factory';
import {decryptToken, encryptToken} from '@/src/lib/security/marketplaceCrypto';
import {getOAuthStateStore, signOAuthState} from '../../server-api/marketplaces/oauth/connect';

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

const TEST_ENCRYPTION_KEY = 'a'.repeat(64);

function createUpdateSupabase() {
  const updates: Array<{
    table: string;
    patch: Record<string, unknown>;
    col: string;
    val: unknown;
  }> = [];
  const supabase = {
    from: (table: string) => ({
      update: (patch: Record<string, unknown>) => ({
        eq: async (col: string, val: unknown) => {
          updates.push({table, patch, col, val});
          return {error: null};
        },
      }),
    }),
  };
  return {supabase, updates};
}

function shopifyConnection(expiresAt: string): ServerConnectionRecord {
  return {
    id: 'conn-shopify-1',
    org_id: '00000000-0000-0000-0000-000000000001',
    platform: 'shopify',
    account_label: 'my-shop.myshopify.com',
    external_store_id: 'my-shop.myshopify.com',
    status: 'connected',
    mode: 'live',
    encrypted_access_token: encryptToken('shpat_secret_access', TEST_ENCRYPTION_KEY),
    encrypted_refresh_token: encryptToken('shprt_secret_refresh', TEST_ENCRYPTION_KEY),
    token_expires_at: expiresAt,
  };
}

describe('Shopify OAuth scopes and 403 diagnostics', () => {
  const prevAppUrl = process.env.APP_URL;
  const prevShopifyClientId = process.env.SHOPIFY_CLIENT_ID;
  const prevShopifyClientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  const prevEncryptionKey = process.env.MARKETPLACE_ENCRYPTION_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.APP_URL = 'https://app.deckledger.com';
    process.env.SHOPIFY_CLIENT_ID = 'test-shopify-client-id';
    process.env.SHOPIFY_CLIENT_SECRET = 'test-shopify-secret';
    process.env.MARKETPLACE_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
    mockGetServiceSupabase.mockReturnValue({});
    mockAuthorizeOrgAdminRequest.mockResolvedValue({ok: true, userId: 'user-1'});
  });

  afterEach(() => {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevShopifyClientId === undefined) delete process.env.SHOPIFY_CLIENT_ID;
    else process.env.SHOPIFY_CLIENT_ID = prevShopifyClientId;
    if (prevShopifyClientSecret === undefined) delete process.env.SHOPIFY_CLIENT_SECRET;
    else process.env.SHOPIFY_CLIENT_SECRET = prevShopifyClientSecret;
    if (prevEncryptionKey === undefined) delete process.env.MARKETPLACE_ENCRYPTION_KEY;
    else process.env.MARKETPLACE_ENCRYPTION_KEY = prevEncryptionKey;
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
      'read_metaobjects',
      'write_metaobjects',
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

  it('requests expiring Shopify tokens and persists encrypted refresh token and expiry', async () => {
    const upsert = vi.fn().mockResolvedValue({error: null});
    mockGetServiceSupabase.mockReturnValue({
      from: vi.fn(() => ({upsert})),
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'shpat_expiring_access',
        expires_in: 3600,
        refresh_token: 'shprt_expiring_refresh',
        refresh_token_expires_in: 7776000,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const entry = {
      orgId: '00000000-0000-0000-0000-000000000001',
      platform: 'shopify' as const,
      nonce: 'nonce-expiring-test',
      shopDomain: 'my-shop.myshopify.com',
      expiresAt: Date.now() + 60_000,
    };
    const state = signOAuthState(entry);
    getOAuthStateStore().set(state, entry);
    const {default: callbackHandler} = await import('../../server-api/marketplaces/oauth/callback');
    const mockRes = createMockRes();

    await callbackHandler(
      {
        method: 'GET',
        query: {state, code: 'auth-code-1'},
        headers: {cookie: 'dl_oauth_nonce=nonce-expiring-test'},
      } as unknown as Request,
      mockRes.res,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://my-shop.myshopify.com/admin/oauth/access_token');
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(headers.Accept).toBe('application/json');
    const form = new URLSearchParams(String(init.body));
    expect(form.get('client_id')).toBe('test-shopify-client-id');
    expect(form.get('client_secret')).toBe('test-shopify-secret');
    expect(form.get('code')).toBe('auth-code-1');
    expect(form.get('expiring')).toBe('1');

    expect(upsert).toHaveBeenCalledTimes(1);
    const [payload, options] = upsert.mock.calls[0] as [
      Record<string, unknown>,
      {onConflict: string},
    ];
    expect(options.onConflict).toBe('org_id,platform');
    expect((payload.settings as {grantedScopes?: unknown}).grantedScopes).toBeNull();
    expect(payload.status).toBe('connected');
    expect(payload.mode).toBe('live');
    expect(String(payload.encrypted_access_token)).not.toContain('shpat_expiring_access');
    expect(decryptToken(String(payload.encrypted_access_token), TEST_ENCRYPTION_KEY)).toBe(
      'shpat_expiring_access',
    );
    expect(String(payload.encrypted_refresh_token)).not.toContain('shprt_expiring_refresh');
    expect(decryptToken(String(payload.encrypted_refresh_token), TEST_ENCRYPTION_KEY)).toBe(
      'shprt_expiring_refresh',
    );
    const expiresAtMs = Date.parse(String(payload.token_expires_at));
    expect(expiresAtMs).toBeGreaterThan(Date.now() + 3500 * 1000);
    expect(expiresAtMs).toBeLessThanOrEqual(Date.now() + 3700 * 1000);
  });

  it('proactively refreshes an expired token, persists the rotated pair, and succeeds', async () => {
    const {supabase, updates} = createUpdateSupabase();
    mockGetServiceSupabase.mockReturnValue(supabase);
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/admin/oauth/access_token')) {
        const form = new URLSearchParams(String(init?.body));
        expect(form.get('grant_type')).toBe('refresh_token');
        expect(form.get('refresh_token')).toBe('shprt_secret_refresh');
        expect(form.get('client_id')).toBe('test-shopify-client-id');
        expect(form.get('client_secret')).toBe('test-shopify-secret');
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              access_token: 'shpat_rotated_access',
              refresh_token: 'shprt_rotated_refresh',
              expires_in: 3600,
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {shop: {name: 'Test Shop', myshopifyDomain: 'my-shop.myshopify.com'}},
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const {adapter} = resolveMarketplaceAdapter(
      shopifyConnection(new Date(Date.now() - 60_000).toISOString()),
    );
    const health = await adapter.verifyConnection();

    expect(health.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const refreshInit = fetchMock.mock.calls[0][1] as RequestInit;
    expect((refreshInit.headers as Record<string, string>)['Content-Type']).toBe(
      'application/x-www-form-urlencoded',
    );
    const graphqlInit = fetchMock.mock.calls[1][1] as RequestInit;
    expect((graphqlInit.headers as Record<string, string>)['X-Shopify-Access-Token']).toBe(
      'shpat_rotated_access',
    );

    expect(updates).toHaveLength(1);
    const update = updates[0];
    expect(update.table).toBe('marketplace_connections');
    expect(update.col).toBe('id');
    expect(update.val).toBe('conn-shopify-1');
    expect(decryptToken(String(update.patch.encrypted_access_token), TEST_ENCRYPTION_KEY)).toBe(
      'shpat_rotated_access',
    );
    expect(decryptToken(String(update.patch.encrypted_refresh_token), TEST_ENCRYPTION_KEY)).toBe(
      'shprt_rotated_refresh',
    );
    expect(Date.parse(String(update.patch.token_expires_at))).toBeGreaterThan(Date.now() + 3500 * 1000);
  });

  it('refreshes once and retries after a reactive Shopify GraphQL 401', async () => {
    const {supabase, updates} = createUpdateSupabase();
    mockGetServiceSupabase.mockReturnValue(supabase);
    let graphqlCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/admin/oauth/access_token')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              access_token: 'shpat_reactive_access',
              refresh_token: 'shprt_reactive_refresh',
              expires_in: 3600,
            }),
        };
      }
      graphqlCalls += 1;
      if (graphqlCalls === 1) {
        return {ok: false, status: 401, text: async () => '{"errors":"Unauthorized"}'};
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {shop: {name: 'Test Shop', myshopifyDomain: 'my-shop.myshopify.com'}},
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const {adapter} = resolveMarketplaceAdapter(
      shopifyConnection(new Date(Date.now() + 60 * 60 * 1000).toISOString()),
    );
    const health = await adapter.verifyConnection();

    expect(health.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(updates).toHaveLength(1);
    expect(decryptToken(String(updates[0].patch.encrypted_access_token), TEST_ENCRYPTION_KEY)).toBe(
      'shpat_reactive_access',
    );
    expect(decryptToken(String(updates[0].patch.encrypted_refresh_token), TEST_ENCRYPTION_KEY)).toBe(
      'shprt_reactive_refresh',
    );
  });

  it('marks the connection as needing reconnect on invalid_grant without leaking secrets', async () => {
    const {supabase, updates} = createUpdateSupabase();
    mockGetServiceSupabase.mockReturnValue(supabase);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () =>
        JSON.stringify({
          error: 'invalid_grant',
          error_description: 'refresh token was rejected',
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const {adapter} = resolveMarketplaceAdapter(
      shopifyConnection(new Date(Date.now() - 60_000).toISOString()),
    );
    const health = await adapter.verifyConnection();

    expect(health.ok).toBe(false);
    expect(health.message).toContain('AUTH_ERROR');
    expect(health.message).toContain('invalid_grant');
    expect(health.message).toContain('RefreshToken');
    expect(health.message).toContain('/admin/oauth/access_token');
    expect(health.message).not.toContain('shprt_secret_refresh');
    expect(health.message).not.toContain('shpat_secret_access');
    expect(health.message).not.toContain('test-shopify-secret');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(updates).toHaveLength(1);
    expect(updates[0].patch.status).toBe('error');
    expect(updates[0].col).toBe('id');
    expect(updates[0].val).toBe('conn-shopify-1');
  });
});

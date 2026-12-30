import crypto from 'crypto';
import type {Request, Response} from 'express';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {computeOrderAccounting} from '@/src/lib/analytics/metrics';
import {computeTrendSeries} from '@/src/lib/dashboard/metrics';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {readExactRawBody} from '@/src/lib/marketplaces/webhookHandler';
import type {TenantWorkspace} from '@/src/types/domain';

const mockAuthorizeOrgAdminRequest = vi.fn();
const mockGetServiceSupabase = vi.fn();
const mockConsumeOrgScanQuota = vi.fn();
const mockRefundOrgScanQuota = vi.fn();

vi.mock('../../src/lib/marketplaces/serverClient', () => ({
  authorizeOrgAdminRequest: (...args: unknown[]) => mockAuthorizeOrgAdminRequest(...args),
  getServiceSupabase: (...args: unknown[]) => mockGetServiceSupabase(...args),
}));

vi.mock('../../src/lib/billing/serverQuota', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/billing/serverQuota')>();
  return {
    ...actual,
    consumeOrgScanQuota: (...args: unknown[]) => mockConsumeOrgScanQuota(...args),
    refundOrgScanQuota: (...args: unknown[]) => mockRefundOrgScanQuota(...args),
  };
});

function createMockRes() {
  let statusCode = 200;
  let body: unknown = null;
  const headers: Record<string, string> = {};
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
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
      return res;
    },
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeaders: () => headers,
  };
}

describe('P0 Security, Quota, Webhook & Financial Math Fixes', () => {
  const prevAppUrl = process.env.APP_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.APP_URL = 'https://app.deckledger.com';
  });

  afterEach(() => {
    if (prevAppUrl === undefined) {
      delete process.env.APP_URL;
    } else {
      process.env.APP_URL = prevAppUrl;
    }
  });

  it('F-03: OAuth connect requires org admin auth and validates Shopify domain', async () => {
    const {default: connectHandler} = await import('../../server-api/marketplaces/oauth/connect');

    mockGetServiceSupabase.mockReturnValue({});
    mockAuthorizeOrgAdminRequest.mockResolvedValue({
      ok: false,
      status: 401,
      error: 'Missing Bearer token.',
    });

    const unauthMock = createMockRes();
    await connectHandler(
      {
        method: 'POST',
        query: {},
        body: {platform: 'shopify', orgId: 'org-1', shopDomain: 'my-shop.myshopify.com'},
        headers: {},
      } as unknown as Request,
      unauthMock.res,
    );
    expect(unauthMock.getStatus()).toBe(401);

    mockAuthorizeOrgAdminRequest.mockResolvedValue({ok: true, userId: 'u-1'});
    const badDomainMock = createMockRes();
    await connectHandler(
      {
        method: 'POST',
        query: {},
        body: {platform: 'shopify', orgId: 'org-1', shopDomain: 'evil.example.com'},
        headers: {authorization: 'Bearer tok'},
      } as unknown as Request,
      badDomainMock.res,
    );
    expect(badDomainMock.getStatus()).toBe(400);
    expect((badDomainMock.getBody() as {error: string}).error).toContain('Invalid Shopify store domain');
  });

  it('F-03: OAuth callback rejects missing CSRF nonce cookie and scopes postMessage targetOrigin', async () => {
    const {default: connectHandler} = await import('../../server-api/marketplaces/oauth/connect');
    const {default: callbackHandler} = await import('../../server-api/marketplaces/oauth/callback');

    mockGetServiceSupabase.mockReturnValue({});
    mockAuthorizeOrgAdminRequest.mockResolvedValue({ok: true, userId: 'u-1'});

    const connectMock = createMockRes();
    await connectHandler(
      {
        method: 'POST',
        query: {},
        body: {platform: 'ebay', orgId: 'org-1'},
        headers: {authorization: 'Bearer tok', accept: 'application/json'},
      } as unknown as Request,
      connectMock.res,
    );
    expect(connectMock.getStatus()).toBe(200);
    const {state} = connectMock.getBody() as {state: string};

    // Missing dl_oauth_nonce cookie must fail closed
    const cbMissingCookie = createMockRes();
    await callbackHandler(
      {
        method: 'GET',
        query: {state, code: 'stub_sandbox_code'},
        headers: {},
      } as unknown as Request,
      cbMissingCookie.res,
    );
    expect(cbMissingCookie.getStatus()).toBe(400);
    const html = String(cbMissingCookie.getBody());
    expect(html).toContain('Invalid or expired OAuth CSRF state');
    expect(html).toContain('https://app.deckledger.com');
    expect(html).not.toContain("postMessage(data, '*')");
  });

  it('F-05: consumeOrgScanQuota fails closed when Supabase RPC errors instead of falling back to in-memory quota', async () => {
    const actual = await vi.importActual<typeof import('@/src/lib/billing/serverQuota')>(
      '@/src/lib/billing/serverQuota',
    );
    const mockSupabase = {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: {message: 'connection refused'},
      }),
    };

    const result = await actual.consumeOrgScanQuota({
      orgId: '00000000-0000-0000-0000-000000000001',
      planTier: 'shop_pro',
      supabase: mockSupabase as never,
    });

    expect(mockSupabase.rpc).toHaveBeenCalledWith('consume_scan_quota', {
      p_org_id: '00000000-0000-0000-0000-000000000001',
      p_monthly_cap: null,
    });
    expect(result.allowed).toBe(false);
    expect(result.source).toBe('none');
  });

  it('F-04: /api/mobile-scan/submit ignores client-supplied remainingScans/planTier and fails closed when RPC denies', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    try {
      mockConsumeOrgScanQuota.mockResolvedValue({
        allowed: false,
        source: 'none',
        scans_used: 150,
        monthly_cap: 150,
        bonus_balance: 0,
        usage_pct: 100,
      });

      const {default: mobileSubmitHandler} = await import('../../server-api/mobile-scan/submit');
      const mockRes = createMockRes();
      const validBase64 = Buffer.alloc(128, 1).toString('base64');

      await mobileSubmitHandler(
        {
          method: 'POST',
          headers: {},
          body: {
            sessionId: 'sess-1',
            token: 'tok-1',
            mode: 'composite',
            composite: {
              region: 'composite',
              mimeType: 'image/jpeg',
              base64Data: validBase64,
            },
            planTier: 'scale',
            remainingScans: 99999,
          },
        } as unknown as Request,
        mockRes.res,
      );

      expect(mockConsumeOrgScanQuota).toHaveBeenCalledTimes(1);
      expect(mockConsumeOrgScanQuota).toHaveBeenCalledWith({
        orgId: 'mobile-demo-org',
        supabase: null,
      });
      expect(mockRes.getStatus()).toBe(429);
    } finally {
      if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
      if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  it('F-06: readExactRawBody preserves exact raw Buffer bytes for HMAC verification and rejects pre-parsed objects', async () => {
    const rawPayload = '{"id":123,  "total_price": "10.00"}';
    const rawBuf = Buffer.from(rawPayload, 'utf8');
    const secret = 'test_webhook_secret';
    const expectedHmac = crypto
      .createHmac('sha256', secret)
      .update(rawBuf)
      .digest('base64');

    const extracted = await readExactRawBody({body: rawBuf} as unknown as Request);
    const actualHmac = crypto
      .createHmac('sha256', secret)
      .update(extracted)
      .digest('base64');
    expect(actualHmac).toBe(expectedHmac);

    await expect(
      readExactRawBody({body: {id: 123, total_price: '10.00'}} as unknown as Request),
    ).rejects.toThrow('Raw request body unavailable');
  });

  it('F-07: computeTrendSeries matches computeOrderAccounting (shipping, packaging, sales tax, FX)', () => {
    const demo = createDemoWorkspace();
    const todayIso = new Date().toISOString();
    const order = {
      ...demo.orders[0],
      id: 'ord-fx-shipping',
      status: 'paid' as const,
      ordered_at: todayIso,
      total_amount: 100,
      sales_tax: 10,
      fee_amount: 8,
      shipping_cost: 5,
      packaging_cost: 1.5,
      fx_rate_snapshot: 1.4,
    };
    const item = {
      ...demo.inventoryItems[0],
      id: 'inv-fx-1',
      cost_basis: 20,
      created_at: todayIso,
    };
    const orderItem = {
      ...demo.orderItems[0],
      id: 'oi-fx-1',
      order_id: order.id,
      inventory_item_id: item.id,
      quantity: 1,
    };

    const workspace: TenantWorkspace = {
      ...demo,
      orders: [order],
      inventoryItems: [item],
      orderItems: [orderItem],
    };

    const trend = computeTrendSeries(workspace, '7d');
    const expected = computeOrderAccounting(order, 20);

    expect(trend.totals.revenue).toBeCloseTo(expected.grossExclTax, 2);
    expect(trend.totals.net_profit).toBeCloseTo(expected.netProfit, 2);
  });
});

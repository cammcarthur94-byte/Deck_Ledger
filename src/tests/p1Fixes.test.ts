import type {Request, Response} from 'express';
import {describe, expect, it, vi} from 'vitest';
import {resolveSafeRedirectUrl} from '../../server-api/billing/checkout';
import {
  computeChannelBreakdown,
  computeTopMovers,
} from '@/src/lib/analytics/metrics';
import {processStripeWebhookEvent} from '@/src/lib/billing/serverQuota';
import {DEFAULT_FX_RATES, type OrgCurrencyContext} from '@/src/lib/currency';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {calculatePlatformFees} from '@/src/lib/formatters';
import {findUnpricedItems} from '@/src/lib/inventory/cleanup';
import {handleMarketplaceOrderWebhook} from '@/src/lib/marketplaces/webhookHandler';
import {computeDefaultIntakeListPrice} from '@/src/lib/pricing/calculateListingPrice';
import {evaluateRepricingRules} from '@/src/lib/repricingEngine';
import type {PriceRule, TenantWorkspace} from '@/src/types/domain';

describe('P1 Fixes Verification Suite', () => {
  it('F-08: processStripeWebhookEvent deletes billing_webhook_events lock if downstream DB mutation fails', async () => {
    const deleteEqMock = vi.fn().mockResolvedValue({error: null});
    const deleteMock = vi.fn().mockReturnValue({eq: deleteEqMock});
    const insertMock = vi.fn().mockResolvedValue({error: null});
    const rpcMock = vi.fn().mockResolvedValue({error: {message: 'db write failed'}});

    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === 'billing_webhook_events') {
          return {insert: insertMock, delete: deleteMock};
        }
        return {};
      }),
      rpc: rpcMock,
    };

    await expect(
      processStripeWebhookEvent({
        supabase: mockSupabase as never,
        event: {
          id: 'evt_fail_1',
          type: 'checkout.session.completed',
          data: {
            object: {
              mode: 'payment',
              metadata: {
                org_id: 'org-1',
                purchase_type: 'scan_pack_250',
              },
            },
          },
        },
      }),
    ).rejects.toThrow('credit_bonus_scans failed');

    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(deleteEqMock).toHaveBeenCalledWith('stripe_event_id', 'evt_fail_1');
  });

  it('F-09: resolveSafeRedirectUrl rejects external phishing hosts and allows configured app origin', () => {
    const prevAppUrl = process.env.APP_URL;
    process.env.APP_URL = 'https://app.deckledger.com';
    try {
      expect(
        resolveSafeRedirectUrl(
          'https://evil-phishing.example.com/steal',
          'https://evil-phishing.example.com',
          '/settings?tab=billing',
        ),
      ).toBe('https://app.deckledger.com/settings?tab=billing');

      expect(
        resolveSafeRedirectUrl(
          'https://app.deckledger.com/settings?tab=billing&checkout=success',
          'https://app.deckledger.com',
          '/settings?tab=billing',
        ),
      ).toBe('https://app.deckledger.com/settings?tab=billing&checkout=success');
    } finally {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });

  it('F-11: marketplace webhook inventory lookup filters deleted_at IS NULL', async () => {
    const isMock = vi.fn().mockReturnValue({
      in: vi.fn().mockResolvedValue({data: []}),
    });
    const eqInvMock = vi.fn().mockReturnValue({is: isMock});
    const selectInvMock = vi.fn().mockReturnValue({eq: eqInvMock});

    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === 'marketplace_connections') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: 'conn-1',
                      org_id: 'org-1',
                      platform: 'shopify',
                      mode: 'live',
                      status: 'connected',
                      encrypted_access_token: (await import('@/src/lib/marketplaces/crypto')).encryptSecret(
                        'shpat_test',
                        process.env.MARKETPLACE_ENCRYPTION_KEY,
                      ),
                      encrypted_refresh_token: null,
                      encrypted_webhook_secret: null,
                      external_store_id: 'shop-1',
                    },
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'marketplace_webhook_events') {
          return {
            insert: async () => ({error: null}),
            update: () => ({
              eq: () => ({
                eq: async () => ({error: null}),
              }),
            }),
          };
        }
        if (table === 'inventory_items') {
          return {select: selectInvMock};
        }
        return {};
      }),
      rpc: vi.fn().mockResolvedValue({data: {id: 'ord-1'}, error: null}),
    };

    const serverClient = await import('@/src/lib/marketplaces/serverClient');
    const spySupa = vi
      .spyOn(serverClient, 'getServiceSupabase')
      .mockReturnValue(mockSupabase as never);

    const prevSecret = process.env.SHOPIFY_WEBHOOK_SECRET;
    const prevKey = process.env.MARKETPLACE_ENCRYPTION_KEY;
    process.env.MARKETPLACE_ENCRYPTION_KEY = 'f'.repeat(64);
    process.env.SHOPIFY_WEBHOOK_SECRET = 'test_secret';
    try {
      const crypto = await import('crypto');
      const rawBody = Buffer.from(
        JSON.stringify({
          id: 'ext-ord-1',
          total_price: '10.00',
          subtotal_price: '10.00',
          line_items: [{sku: 'SKU-1', quantity: 1, price: '10.00'}],
        }),
        'utf8',
      );
      const hmac = crypto
        .createHmac('sha256', 'test_secret')
        .update(rawBody)
        .digest('base64');

      const res = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      } as unknown as Response;

      await handleMarketplaceOrderWebhook(
        'shopify',
        {
          method: 'POST',
          headers: {
            'x-shopify-hmac-sha256': hmac,
            'x-deckledger-org-id': 'org-1',
          },
          body: rawBody,
        } as unknown as Request,
        res,
      );

      expect(isMock).toHaveBeenCalledWith('deleted_at', null);
    } finally {
      spySupa.mockRestore();
      if (prevSecret === undefined) delete process.env.SHOPIFY_WEBHOOK_SECRET;
      else process.env.SHOPIFY_WEBHOOK_SECRET = prevSecret;
      if (prevKey === undefined) delete process.env.MARKETPLACE_ENCRYPTION_KEY;
      else process.env.MARKETPLACE_ENCRYPTION_KEY = prevKey;
    }
  });

  it('F-17: evaluateRepricingRules converts USD market_price_usd to CAD base_currency before evaluating', () => {
    const demo = createDemoWorkspace();
    const cadCtx: OrgCurrencyContext = {
      baseCurrency: 'CAD',
      fxRates: {...DEFAULT_FX_RATES, CAD: 1.4},
      fxBufferPct: 0,
    };
    const item = {
      ...demo.inventoryItems[0],
      id: 'inv-cad-1',
      list_price: 20.0, // CAD
      market_price_usd: 10.0, // USD -> 14.00 CAD
      market_price: 14.0,
      manual_price_override: false,
      exclude_from_listing: false,
      is_bulk: false,
      status: 'in_stock' as const,
      listed_at: '2026-01-01T00:00:00.000Z',
      last_repriced_at: null,
    };
    const rule: PriceRule = {
      id: 'rule-cad-1',
      org_id: demo.organization.id,
      name: 'Aging 30d',
      is_active: true,
      priority: 10,
      trigger_type: 'aging_unsold',
      scope: {exclude_bulk: true},
      trigger_config: {
        tiers: [{days: 30, adjustment_type: 'pct_vs_market', value: -10}],
        base: 'market_price',
      },
      approval_mode: 'queue',
      guardrails: {
        min_price_floor: 1.0,
        max_single_drop_pct: 50,
        cooldown_days: 7,
        min_delta_amount: 0.1,
        min_delta_pct: 2,
        rounding_mode: 'exact',
      },
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    };

    const result = evaluateRepricingRules({
      items: [item],
      rules: [rule],
      currencyCtx: cadCtx,
      now: new Date('2026-03-01T00:00:00.000Z'),
    });

    expect(result.candidates).toHaveLength(1);
    // 10.00 USD * 1.40 = 14.00 CAD; -10% = 12.60 CAD
    expect(result.candidates[0].marketPriceAtEval).toBe(14);
    expect(result.candidates[0].proposedPrice).toBe(12.6);
  });

  it('F-18: calculatePlatformFees converts fixed_fee from feeConfig currency to listingCurrency', () => {
    const cadCtx: OrgCurrencyContext = {
      baseCurrency: 'CAD',
      fxRates: {...DEFAULT_FX_RATES, CAD: 1.4},
      fxBufferPct: 0,
    };
    const feeConfigs = [
      {
        id: 'fc-1',
        org_id: 'org-1',
        platform: 'ebay' as const,
        currency: 'USD' as const,
        percent_fee: 10,
        fixed_fee: 0.5, // $0.50 USD -> $0.70 CAD
        created_at: '',
        updated_at: '',
      },
    ];

    const res = calculatePlatformFees('ebay', 10.0, feeConfigs, {
      listingCurrency: 'CAD',
      currencyCtx: cadCtx,
    });
    // 10% of 10.00 = 1.00 CAD + 0.70 CAD = 1.70 CAD
    expect(res.estimatedFees).toBe(1.7);
    expect(res.estimatedEarnings).toBe(8.3);
  });

  it('F-19: computeChannelBreakdown and computeTopMovers apply fx_rate_snapshot', () => {
    const demo = createDemoWorkspace();
    const order = {
      ...demo.orders[0],
      id: 'ord-fx',
      platform: 'ebay' as const,
      total_amount: 100,
      fee_amount: 10,
      fx_rate_snapshot: 1.4,
    };
    const item = {
      ...demo.inventoryItems[0],
      id: 'inv-fx',
      cost_basis: 20, // CAD
    };
    const orderItem = {
      ...demo.orderItems[0],
      id: 'oi-fx',
      order_id: 'ord-fx',
      inventory_item_id: 'inv-fx',
      quantity: 2,
      unit_price: 50, // USD -> 70 CAD each
    };
    const workspace: TenantWorkspace = {
      ...demo,
      orders: [order],
      inventoryItems: [item],
      orderItems: [orderItem],
    };

    const channels = computeChannelBreakdown(workspace, [order]);
    const ebay = channels.find((c) => c.platformKey === 'ebay')!;
    expect(ebay.revenue).toBe(140);
    expect(ebay.fees).toBe(14);

    const movers = computeTopMovers(workspace, [order]);
    expect(movers.mode).toBe('sold_profit');
    // (50 * 1.4 - 20) * 2 = (70 - 20) * 2 = 100
    expect(movers.rows[0].metricAmount).toBe(100);
  });

  it('F-21: findUnpricedItems and computeDefaultIntakeListPrice exclude manual_price_override items', () => {
    const demo = createDemoWorkspace();
    const lockedItem = {
      ...demo.inventoryItems[0],
      id: 'inv-locked-0',
      list_price: 0,
      market_price_usd: 15,
      manual_price_override: true,
      is_bulk: false,
      exclude_from_listing: false,
      status: 'in_stock' as const,
      deleted_at: null,
    };

    expect(findUnpricedItems([lockedItem])).toHaveLength(0);
    expect(
      computeDefaultIntakeListPrice({
        item: lockedItem,
        rules: demo.repricingRules,
        feeConfigs: demo.platformFeeConfigs,
      }),
    ).toBe(0);
  });
});

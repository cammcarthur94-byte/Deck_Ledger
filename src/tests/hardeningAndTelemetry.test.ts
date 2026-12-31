import type {Request, Response} from 'express';
import {describe, expect, it, vi} from 'vitest';
import healthHandler from '@/server-api/health';
import {
  estimateGeminiCostUsd,
  summarizeBatchScanTelemetry,
  type ScanTelemetryEvent,
} from '@/src/lib/gemini/telemetry';
import {ShopifyAdapter} from '@/src/lib/marketplaces/adapters';
import {resolveMarketPriceQuote} from '@/src/lib/pricing/router';

describe('Hardening, Telemetry, Shopify 2026-10, Pricing & Health', () => {
  it('summarizes 50-card Gemini scan batch telemetry around target cost', () => {
    const events: ScanTelemetryEvent[] = Array.from({length: 50}, (_, idx) => {
      const promptTokens = 820 + (idx % 5) * 10;
      const candidateTokens = 140 + (idx % 3) * 10;
      return {
        model: 'gemini-3.1-flash-lite',
        pass1Model: 'gemini-3.1-flash-lite',
        pass2Model: null,
        promptTokens,
        candidateTokens,
        totalTokens: promptTokens + candidateTokens,
        mediaResolution: 'dual_crop',
        latencyMs: 650 + (idx % 4) * 50,
        estimatedCostUsd: estimateGeminiCostUsd({
          model: 'gemini-3.1-flash-lite',
          promptTokens,
          candidateTokens,
        }),
        catalogMatched: true,
      };
    });

    const summary = summarizeBatchScanTelemetry(events);
    expect(summary.scanCount).toBe(50);
    expect(summary.avgPromptTokens).toBeGreaterThan(800);
    expect(summary.avgCostPerScanUsd).toBeLessThan(0.001);
    expect(summary.totalEstimatedCostUsd).toBeGreaterThan(0);
  });

  it('uses Shopify 2026-10 inventorySetQuantities without deprecated ignoreCompareQuantity', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: {createdAt: '2026-12-27T00:00:00Z'},
            userErrors: [],
          },
        },
      }),
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      const adapter = new ShopifyAdapter({
        accessToken: 'shpat_test',
        externalStoreId: 'test-shop.myshopify.com',
      });
      const res = await adapter.syncQuantity({
        sku: 'PKM-MEW-199',
        quantity: 4,
        inventoryItemExternalId: 'gid://shopify/InventoryItem/123',
        locationExternalId: 'gid://shopify/Location/456',
      });

      expect(res.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/admin/api/2026-10/graphql.json');
      const bodyStr = String(init.body ?? '');
      expect(bodyStr).not.toContain('ignoreCompareQuantity');
      const parsedBody = JSON.parse(bodyStr) as {
        variables: {
          input: {
            quantities: Array<{changeFromQuantity: number | null; quantity: number}>;
          };
        };
      };
      expect(parsedBody.variables.input.quantities[0].changeFromQuantity).toBeNull();
      expect(parsedBody.variables.input.quantities[0].quantity).toBe(4);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns null quote (Needs Pricing) instead of $0.00 for Sports / unmatched cards', async () => {
    const res = await resolveMarketPriceQuote({
      game: 'Sports Cards',
      setCode: 'PRIZM',
      cardNumber: '123',
      cardName: 'Victor Wembanyama',
      language: 'EN',
      finish: 'holo',
    });

    expect(res.quote).toBeNull();
    expect(res.missing_reason).toBe('not_found');
  });

  it('returns non-secret healthy JSON payload from GET /api/health', async () => {
    let statusCode = 0;
    let body: unknown = null;
    const req = {method: 'GET'} as unknown as Request;
    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(payload: unknown) {
        body = payload;
        return res;
      },
    } as unknown as Response;

    await healthHandler(req, res);

    expect(statusCode).toBe(200);
    const payload = body as {
      ok: boolean;
      status: string;
      timestamp: string;
      checks: {app: string; supabase: string};
    };
    expect(payload.ok).toBe(true);
    expect(payload.status).toBe('healthy');
    expect(payload.timestamp).toBeTruthy();
    expect(payload.checks.app).toBe('ok');
  });
});

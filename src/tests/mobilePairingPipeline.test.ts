import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {Request, Response} from 'express';
import {buildPairingUrl} from '@/src/lib/scanning/pairing';
import {
  createPairingSession,
  listBatchScanItems,
  resetPairingStoreForTest,
  updatePairingSessionStatus,
  validatePairingCredential,
} from '@/src/lib/scanning/pairingStore';

const mockConsumeOrgScanQuota = vi.fn();
const mockRefundOrgScanQuota = vi.fn();
const mockRunCardScan = vi.fn();
const mockResolveMarketPriceQuote = vi.fn();
const mockGetServiceSupabase = vi.fn();

vi.mock('@/src/lib/billing/serverQuota', () => ({
  consumeOrgScanQuota: (...args: unknown[]) => mockConsumeOrgScanQuota(...args),
  refundOrgScanQuota: (...args: unknown[]) => mockRefundOrgScanQuota(...args),
}));

vi.mock('@/src/lib/gemini/server', async () => {
  const actual = await vi.importActual<typeof import('@/src/lib/gemini/server')>(
    '@/src/lib/gemini/server',
  );
  return {
    ...actual,
    runCardScan: (...args: unknown[]) => mockRunCardScan(...args),
  };
});

vi.mock('@/src/lib/pricing/router', () => ({
  resolveMarketPriceQuote: (...args: unknown[]) => mockResolveMarketPriceQuote(...args),
}));

vi.mock('@/src/lib/marketplaces/serverClient', () => ({
  getServiceSupabase: () => mockGetServiceSupabase(),
}));

import uploadHandler from '@/server-api/scans/upload';

function createMockResponse() {
  const state: {statusCode: number; body: unknown} = {
    statusCode: 200,
    body: null,
  };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
  } as unknown as Response;
  return {res, state};
}

describe('Mobile QR Pairing & Scan Upload Pipeline', () => {
  beforeEach(() => {
    resetPairingStoreForTest();
    vi.clearAllMocks();
    mockGetServiceSupabase.mockReturnValue(null);
    mockConsumeOrgScanQuota.mockResolvedValue({
      allowed: true,
      monthly_cap: 1500,
      scans_used: 1,
      bonus_balance: 0,
    });
    mockRefundOrgScanQuota.mockResolvedValue(undefined);
  });

  it('enforces https:// in production pairing URLs while preserving local dev origins', () => {
    const prodUrl = buildPairingUrl({
      token: 'tok_abc',
      publicAppUrl: 'http://app.deckledger.com',
      currentOrigin: 'http://localhost:3000',
    });
    expect(prodUrl).toBe('https://app.deckledger.com/pair/tok_abc');

    const localUrl = buildPairingUrl({
      token: 'tok_local',
      publicAppUrl: null,
      currentOrigin: 'http://192.168.1.50:3000',
    });
    expect(localUrl).toBe('http://192.168.1.50:3000/pair/tok_local');

    const localhostUrl = buildPairingUrl({
      token: 'tok_dev',
      publicAppUrl: null,
      currentOrigin: 'http://localhost:3000',
    });
    expect(localhostUrl).toBe('http://localhost:3000/pair/tok_dev');
  });

  it('creates and validates pairing sessions by token or 6-digit short code and rejects ended sessions', async () => {
    const session = await createPairingSession({
      orgId: 'org-1',
      batchId: 'batch-1',
      supabase: null,
    });

    expect(session.short_code).toMatch(/^\d{6}$/);
    expect(session.status).toBe('active');

    const byToken = await validatePairingCredential({
      token: session.pairing_token,
      supabase: null,
    });
    expect(byToken.ok).toBe(true);
    if (byToken.ok) {
      expect(byToken.session.batch_id).toBe('batch-1');
    }

    const byShortCode = await validatePairingCredential({
      shortCode: session.short_code,
      supabase: null,
    });
    expect(byShortCode.ok).toBe(true);

    await updatePairingSessionStatus({
      pairingToken: session.pairing_token,
      status: 'ended',
      supabase: null,
    });

    const afterEnd = await validatePairingCredential({
      token: session.pairing_token,
      supabase: null,
    });
    expect(afterEnd.ok).toBe(false);
    if (!afterEnd.ok) {
      expect(afterEnd.status).toBe(401);
    }
  });

  it('derives org_id and batch_id from pairingToken, inserts processing before Gemini, and marks matched with MarketPriceQuote', async () => {
    const session = await createPairingSession({
      orgId: 'org-live',
      batchId: 'batch-live',
      supabase: null,
    });

    let sawProcessingRowBeforeGeminiFinished = false;
    mockRunCardScan.mockImplementation(async () => {
      const items = await listBatchScanItems({batchId: 'batch-live', supabase: null});
      sawProcessingRowBeforeGeminiFinished =
        items.length === 1 && items[0].status === 'processing';
      return {
        game: 'Pokémon',
        cardName: 'Pikachu ex',
        setName: 'Surging Sparks',
        setCode: 'SSP',
        collectorNumber: '057/191',
        rarity: 'Ultra Rare',
        year: 2024,
        finish: 'holo',
        allowedFinishes: ['normal', 'holo'],
        needsFinishReview: false,
        language: 'EN',
        languageConfidence: 98,
        conditionEstimate: 'NM',
        confidence: 0.96,
        autoLocked: true,
        imageQuality: 'good',
        identifiersRead: {
          setSymbolDescription: null,
          setCodeLocation: null,
          rarityIndicatorDescription: null,
          copyrightLine: null,
          foilCueDescription: null,
        },
        marketPrice: null,
        diagnosticReason: null,
      };
    });

    mockResolveMarketPriceQuote.mockResolvedValue({
      quote: {
        card_key: 'pokemon:ssp:057/191:en:holo',
        source: 'tcgcsv',
        price_type: 'market',
        amount_raw: 28.5,
        currency_raw: 'USD',
        condition_basis: 'NM',
        confidence: 'high',
        fetched_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      },
      cacheHit: false,
      staleFallback: false,
    });

    const req = {
      method: 'POST',
      body: {
        pairingToken: session.pairing_token,
        orgId: 'spoofed-org',
        sessionId: 'spoofed-batch',
        crops: [
          {
            region: 'full',
            mimeType: 'image/webp',
            base64Data: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          },
        ],
      },
    } as unknown as Request;
    const {res, state} = createMockResponse();

    await uploadHandler(req, res);

    expect(state.statusCode).toBe(200);
    expect(sawProcessingRowBeforeGeminiFinished).toBe(true);
    const body = state.body as {item: {org_id: string; batch_id: string; status: string; estimated_price: number}};
    expect(body.item.org_id).toBe('org-live');
    expect(body.item.batch_id).toBe('batch-live');
    expect(body.item.status).toBe('matched');
    expect(body.item.estimated_price).toBe(28.5);
    expect(mockRefundOrgScanQuota).not.toHaveBeenCalled();
  });

  it('marks needs_review when catalog verification finds no market quote', async () => {
    const session = await createPairingSession({
      orgId: 'org-2',
      batchId: 'batch-2',
      supabase: null,
    });

    mockRunCardScan.mockResolvedValue({
      game: 'Pokémon',
      cardName: 'Mystery Promo',
      setName: null,
      setCode: null,
      collectorNumber: null,
      rarity: null,
      year: null,
      finish: 'normal',
      allowedFinishes: ['normal', 'holo'],
      needsFinishReview: false,
      language: 'EN',
      languageConfidence: 90,
      conditionEstimate: 'NM',
      confidence: 0.72,
      autoLocked: false,
      imageQuality: 'good',
      identifiersRead: {
        setSymbolDescription: null,
        setCodeLocation: null,
        rarityIndicatorDescription: null,
        copyrightLine: null,
        foilCueDescription: null,
      },
      marketPrice: null,
      diagnosticReason: null,
    });
    mockResolveMarketPriceQuote.mockResolvedValue({
      quote: null,
      cacheHit: false,
      staleFallback: false,
    });

    const req = {
      method: 'POST',
      body: {
        pairingToken: session.pairing_token,
        crops: [
          {
            region: 'full',
            mimeType: 'image/webp',
            base64Data: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          },
        ],
      },
    } as unknown as Request;
    const {res, state} = createMockResponse();

    await uploadHandler(req, res);

    expect(state.statusCode).toBe(200);
    const body = state.body as {item: {status: string}};
    expect(body.item.status).toBe('needs_review');
  });

  it('refunds scan quota and marks failed with diagnostic_reason on Gemini error', async () => {
    const session = await createPairingSession({
      orgId: 'org-3',
      batchId: 'batch-3',
      supabase: null,
    });

    mockRunCardScan.mockRejectedValue(new Error('Gemini timed out after 12s.'));

    const req = {
      method: 'POST',
      body: {
        pairingToken: session.pairing_token,
        crops: [
          {
            region: 'full',
            mimeType: 'image/webp',
            base64Data: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          },
        ],
      },
    } as unknown as Request;
    const {res, state} = createMockResponse();

    await uploadHandler(req, res);

    expect(state.statusCode).toBe(502);
    expect(mockRefundOrgScanQuota).toHaveBeenCalledWith({
      orgId: 'org-3',
      supabase: null,
    });
    const items = await listBatchScanItems({batchId: 'batch-3', supabase: null});
    expect(items).toHaveLength(1);
    expect(items[0].status).toBe('failed');
    expect(items[0].diagnostic_reason).toContain('Gemini timed out');
  });

  it('returns HTTP 500 JSON error and refunds quota if service_role insert into scan_items fails', async () => {
    const fakeSupabase = {
      from(table: string) {
        if (table === 'mobile_pairing_sessions') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 'pair-1',
                    org_id: 'org-db',
                    batch_id: 'batch-db',
                    pairing_token: 'tok-db',
                    short_code: '123456',
                    expires_at: new Date(Date.now() + 60_000).toISOString(),
                    status: 'active',
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          insert: async () => ({
            error: {message: 'RLS or constraint violation'},
          }),
          upsert: async () => ({
            error: {message: 'RLS or constraint violation'},
          }),
        };
      },
    };
    mockGetServiceSupabase.mockReturnValue(fakeSupabase);

    const req = {
      method: 'POST',
      body: {
        pairingToken: 'tok-db',
        crops: [
          {
            region: 'full',
            mimeType: 'image/webp',
            base64Data: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          },
        ],
      },
    } as unknown as Request;
    const {res, state} = createMockResponse();

    await uploadHandler(req, res);

    expect(state.statusCode).toBe(500);
    expect((state.body as {error: string}).error).toContain('Could not stage scan row in database');
    expect(mockRunCardScan).not.toHaveBeenCalled();
    expect(mockRefundOrgScanQuota).toHaveBeenCalledWith({
      orgId: 'org-db',
      source: undefined,
      supabase: fakeSupabase,
    });
  });
});

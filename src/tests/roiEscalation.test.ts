import type {Request, Response} from 'express';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  analyzeCardCropsWithGemini,
  type GeminiPassCallRequest,
  type GeminiPassCallResponse,
} from '@/src/lib/gemini/server';
import {
  estimateGeminiCostUsd,
  summarizeBatchScanTelemetry,
  type ScanTelemetryEvent,
} from '@/src/lib/gemini/telemetry';
import type {CatalogLookupFn} from '@/src/lib/scanning/catalogVerifier';
import {
  enhanceCodeStripBuffer,
  evaluateCodeStripGlare,
} from '@/src/lib/scanning/enhanceCodeStrip';
import {
  createPairingSession,
  resetPairingStoreForTest,
} from '@/src/lib/scanning/pairingStore';
import type {ValidatedCropInput} from '@/src/lib/scanning/requestValidation';
import {
  computeRoiPixelRects,
  getRoiCropRegions,
} from '@/src/lib/scanning/roiProfiles';

const mockConsumeOrgScanQuota = vi.fn();
const mockRefundOrgScanQuota = vi.fn();
const mockResolveMarketPriceQuote = vi.fn();
const mockGetServiceSupabase = vi.fn();

vi.mock('@/src/lib/billing/serverQuota', () => ({
  consumeOrgScanQuota: (...args: unknown[]) => mockConsumeOrgScanQuota(...args),
  refundOrgScanQuota: (...args: unknown[]) => mockRefundOrgScanQuota(...args),
}));

vi.mock('@/src/lib/pricing/router', () => ({
  resolveMarketPriceQuote: (...args: unknown[]) => mockResolveMarketPriceQuote(...args),
}));

vi.mock('@/src/lib/marketplaces/serverClient', () => ({
  getServiceSupabase: () => mockGetServiceSupabase(),
}));

import uploadHandler from '@/server-api/scans/upload';

const FULL_CARD_CROP: ValidatedCropInput = {
  region: 'full',
  mimeType: 'image/webp',
  base64Data: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  byteLength: 38,
};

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

describe('Game-Aware ROI Profiles, Code-Strip Enhancement & Confidence Escalation', () => {
  beforeEach(() => {
    resetPairingStoreForTest();
    vi.clearAllMocks();
    mockGetServiceSupabase.mockReturnValue(null);
    mockConsumeOrgScanQuota.mockResolvedValue({
      allowed: true,
      source: 'monthly',
      monthly_cap: 1500,
      scans_used: 1,
      bonus_balance: 0,
    });
    mockRefundOrgScanQuota.mockResolvedValue(undefined);
    mockResolveMarketPriceQuote.mockResolvedValue({
      quote: {amount_raw: 48.0, currency: 'USD', source: 'catalog_cache'},
      missing_reason: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. getRoiCropRegions("yugioh", "escalation") returns mid-right set-code zone (y: 0.57-0.70) and bottom-left passcode strip', () => {
    const ygoEscalation = getRoiCropRegions('yugioh', 'escalation');
    expect(ygoEscalation).toHaveLength(2);

    const midRight = ygoEscalation.find((r) => r.regionKey === 'midRight');
    const bottomLeft = ygoEscalation.find((r) => r.regionKey === 'bottomLeft');
    expect(midRight).toBeDefined();
    expect(midRight?.yMin).toBeCloseTo(0.57, 2);
    expect(midRight?.yMax).toBeCloseTo(0.7, 2);
    expect(midRight?.xMin).toBeCloseTo(0.5, 2);
    expect(midRight?.xMax).toBeCloseTo(0.98, 2);

    expect(bottomLeft).toBeDefined();
    expect(bottomLeft?.yMin).toBeCloseTo(0.9, 2);
    expect(bottomLeft?.yMax).toBeCloseTo(0.99, 2);
    expect(bottomLeft?.xMin).toBeCloseTo(0.02, 2);
    expect(bottomLeft?.xMax).toBeCloseTo(0.38, 2);

    // Ensure pixel rects stay strictly within card bounds
    const rects = computeRoiPixelRects(1000, 1400, 'yugioh', 'escalation');
    expect(rects).toHaveLength(2);
    for (const r of rects) {
      expect(r.sx).toBeGreaterThanOrEqual(0);
      expect(r.sy).toBeGreaterThanOrEqual(0);
      expect(r.sx + r.sw).toBeLessThanOrEqual(1000);
      expect(r.sy + r.sh).toBeLessThanOrEqual(1400);
    }

    // Also verify Pokémon escalation includes vintage expansion symbol zone
    const pkmnEscalation = getRoiCropRegions('pokemon', 'escalation');
    expect(pkmnEscalation.some((r) => r.id === 'pokemon_vintage_expansion_symbol')).toBe(true);
  });

  it('2. enhanceCodeStrip processes pixel buffers safely without NaN/blank data and detects >18% code-zone glare', () => {
    const width = 20;
    const height = 10;
    const pixelCount = width * height;
    const lowContrastBuf = new Uint8ClampedArray(pixelCount * 4);
    for (let i = 0; i < pixelCount; i += 1) {
      const val = 90 + (i % 40);
      lowContrastBuf[i * 4] = val;
      lowContrastBuf[i * 4 + 1] = val;
      lowContrastBuf[i * 4 + 2] = val;
      lowContrastBuf[i * 4 + 3] = 255;
    }

    const enhanced = enhanceCodeStripBuffer(lowContrastBuf, width, height, {
      enhanceCodeStrip: true,
    });
    expect(enhanced.enhanced).toBe(true);
    expect(enhanced.hasGlareWarning).toBe(false);
    expect(enhanced.data).toHaveLength(lowContrastBuf.length);

    let nonZeroCount = 0;
    for (let i = 0; i < enhanced.data.length; i += 4) {
      expect(Number.isNaN(enhanced.data[i])).toBe(false);
      expect(enhanced.data[i]).toBeGreaterThanOrEqual(0);
      expect(enhanced.data[i]).toBeLessThanOrEqual(255);
      if (enhanced.data[i] > 0) nonZeroCount += 1;
    }
    expect(nonZeroCount).toBeGreaterThan(0);

    // Optional A/B flag: enhanceCodeStrip: false skips enhancement cleanly
    const skipped = enhanceCodeStripBuffer(lowContrastBuf, width, height, {
      enhanceCodeStrip: false,
    });
    expect(skipped.enhanced).toBe(false);
    expect(Array.from(skipped.data)).toEqual(Array.from(lowContrastBuf));

    // Specular glare > 18% near-white pixels triggers targeted glare warning
    const glareBuf = new Uint8ClampedArray(pixelCount * 4);
    for (let i = 0; i < pixelCount; i += 1) {
      const isHotspot = i < Math.ceil(pixelCount * 0.25); // 25% clipped near-white
      const v = isHotspot ? 252 : 60;
      glareBuf[i * 4] = v;
      glareBuf[i * 4 + 1] = v;
      glareBuf[i * 4 + 2] = v;
      glareBuf[i * 4 + 3] = 255;
    }
    const glareCheck = evaluateCodeStripGlare(glareBuf, width, height);
    expect(glareCheck.glareRatio).toBeGreaterThan(0.18);
    expect(glareCheck.hasGlareWarning).toBe(true);
  });

  it('3. exact catalog match on Pass 1 skips Pass 2 completely (1 Gemini call total)', async () => {
    const invokeGeminiPass = vi.fn(
      async (req: GeminiPassCallRequest): Promise<GeminiPassCallResponse> => {
        expect(req.pass).toBe('pass1');
        expect(req.crops).toHaveLength(1);
        expect(req.crops[0].region).toBe('full');
        return {
          rawJson: {
            game: 'Magic: The Gathering',
            cardName: 'Guide of Souls',
            setName: 'Modern Horizons 3',
            printed_set_code: 'MH3',
            printed_card_number: '029',
            printed_copyright_year: '2024',
            setCode: 'MH3',
            collectorNumber: '029',
            rarity: 'Rare',
            year: 2024,
            finish: 'normal',
            language: 'EN',
            languageConfidence: 98,
            conditionEstimate: 'NM',
            imageQuality: 'good',
            confidence: 0.96,
          },
          usageMetadata: {promptTokenCount: 310, candidatesTokenCount: 64},
        };
      },
    );

    const catalogLookup = vi.fn<CatalogLookupFn>(async () => ({
      game: 'Magic: The Gathering',
      setCode: 'MH3',
      collectorNumber: '029',
      cardName: 'Guide of Souls',
      setName: 'Modern Horizons 3',
      rarity: 'Rare',
      year: 2024,
      allowedFinishes: ['normal', 'holo'],
      marketPrice: 5.5,
    }));

    const result = await analyzeCardCropsWithGemini({
      crops: [FULL_CARD_CROP],
      useSingleCropPass1: true,
      invokeGeminiPass,
      catalogLookup,
    });

    expect(invokeGeminiPass).toHaveBeenCalledTimes(1);
    expect(result.scanMeta?.modelUsed).toBe('pass1');
    expect(result.scanMeta?.pass2Model).toBeNull();
    expect(result.scanMeta?.catalogMatched).toBe(true);
    expect(result.cardName).toBe('Guide of Souls');
  });

  it('4. set_number_name_mismatch, ambiguous_reprint, and null set_code each trigger exactly 1 Pass 2 escalation with game-aware ROI crops', async () => {
    const scenarios: Array<{
      label: string;
      pass1Json: GeminiPassCallResponse['rawJson'];
      pass1CatalogRecord: Awaited<ReturnType<CatalogLookupFn>>;
      expectedReason: string;
      expectedRoiRegions: string[];
    }> = [
      {
        label: 'set_number_name_mismatch',
        pass1Json: {
          game: 'Yu-Gi-Oh!',
          cardName: 'Dark Magician', // Mismatches LOB-EN001 Blue-Eyes White Dragon
          printed_set_code: 'LOB',
          printed_card_number: 'LOB-EN001',
          setCode: 'LOB',
          collectorNumber: 'LOB-EN001',
          rarity: 'Ultra Rare',
          year: 2002,
          finish: 'holo',
          language: 'EN',
          languageConfidence: 95,
          conditionEstimate: 'NM',
          imageQuality: 'good',
          confidence: 0.9,
        },
        pass1CatalogRecord: {
          game: 'Yu-Gi-Oh!',
          setCode: 'LOB',
          collectorNumber: 'LOB-EN001',
          cardName: 'Blue-Eyes White Dragon',
          setName: 'Legend of Blue Eyes White Dragon',
          rarity: 'Ultra Rare',
          year: 2002,
          allowedFinishes: ['holo'],
          marketPrice: 48.0,
        },
        expectedReason: 'set_number_name_mismatch',
        expectedRoiRegions: ['midRight', 'bottomLeft'],
      },
      {
        label: 'ambiguous_reprint',
        pass1Json: {
          game: 'Yu-Gi-Oh!',
          cardName: 'Blue-Eyes White Dragon',
          printed_set_code: 'SDK',
          printed_card_number: 'SDK-001',
          setCode: 'SDK',
          collectorNumber: 'SDK-001',
          rarity: 'Ultra Rare',
          year: 2002,
          finish: 'holo',
          language: 'EN',
          languageConfidence: 95,
          conditionEstimate: 'NM',
          imageQuality: 'good',
          confidence: 0.88,
        },
        pass1CatalogRecord: null,
        expectedReason: 'catalog_mismatch',
        expectedRoiRegions: ['midRight', 'bottomLeft'],
      },
      {
        label: 'null set_code',
        pass1Json: {
          game: 'Pokémon',
          cardName: 'Charizard ex',
          printed_set_code: null,
          printed_card_number: '199/165',
          setCode: null,
          collectorNumber: '199/165',
          rarity: 'Special Illustration Rare',
          year: 2023,
          finish: 'holo',
          language: 'EN',
          languageConfidence: 95,
          conditionEstimate: 'NM',
          imageQuality: 'good',
          confidence: 0.87,
        },
        pass1CatalogRecord: null,
        expectedReason: 'missing_set_or_number',
        expectedRoiRegions: ['bottomStrip', 'midRight'],
      },
    ];

    for (const s of scenarios) {
      const passCalls: GeminiPassCallRequest[] = [];
      const invokeGeminiPass = vi.fn(
        async (req: GeminiPassCallRequest): Promise<GeminiPassCallResponse> => {
          passCalls.push(req);
          if (req.pass === 'pass1') {
            return {
              rawJson: s.pass1Json,
              usageMetadata: {promptTokenCount: 300, candidatesTokenCount: 60},
            };
          }
          return {
            rawJson: {
              game: s.pass1Json.game,
              cardName: 'Blue-Eyes White Dragon',
              setName: 'Legend of Blue Eyes White Dragon',
              printed_set_code: 'LOB',
              printed_card_number: 'LOB-EN001',
              setCode: 'LOB',
              collectorNumber: 'LOB-EN001',
              rarity: 'Ultra Rare',
              year: 2002,
              finish: 'holo',
              language: 'EN',
              languageConfidence: 98,
              conditionEstimate: 'NM',
              imageQuality: 'good',
              confidence: 0.96,
            },
            usageMetadata: {promptTokenCount: 620, candidatesTokenCount: 110},
          };
        },
      );

      const catalogLookup = vi.fn<CatalogLookupFn>(async (query) => {
        if (query.setCode === 'LOB' && query.collectorNumber === 'LOB-EN001') {
          return s.pass1CatalogRecord ?? {
            game: 'Yu-Gi-Oh!',
            setCode: 'LOB',
            collectorNumber: 'LOB-EN001',
            cardName: 'Blue-Eyes White Dragon',
            setName: 'Legend of Blue Eyes White Dragon',
            rarity: 'Ultra Rare',
            year: 2002,
            allowedFinishes: ['holo'],
            marketPrice: 48.0,
          };
        }
        return null;
      });

      const result = await analyzeCardCropsWithGemini({
        crops: [FULL_CARD_CROP],
        useSingleCropPass1: true,
        escalationCropsResolver: ({roiRegions}) =>
          roiRegions.map((r) => ({
            region: r.regionKey,
            mimeType: 'image/webp' as const,
            base64Data: FULL_CARD_CROP.base64Data,
            byteLength: FULL_CARD_CROP.byteLength,
          })),
        invokeGeminiPass,
        catalogLookup,
      });

      expect(invokeGeminiPass, s.label).toHaveBeenCalledTimes(2);
      expect(passCalls[0].crops).toHaveLength(1);
      expect(passCalls[1].crops.map((c) => c.region)).toEqual([
        'full',
        ...s.expectedRoiRegions,
      ]);
      expect(result.scanMeta?.escalationReason).toBe(s.expectedReason);
      expect(result.scanMeta?.modelUsed).toBe('pass1+pass2');
    }
  });

  it('5. Pass 2 never double-charges scan quota and summarizeBatchScanTelemetry reports combined cost + escalation %', async () => {
    const session = await createPairingSession({
      orgId: 'org-roi-quota',
      batchId: 'batch-roi-quota',
      supabase: null,
    });

    // Simulate upload endpoint with 1 scan that has null setCode -> triggers escalation
    // Quota must be consumed ONCE total.
    const req = {
      method: 'POST',
      body: {
        pairingToken: session.pairing_token,
        mode: 'full_corners',
        crops: [
          {
            region: 'full',
            mimeType: 'image/webp',
            base64Data: FULL_CARD_CROP.base64Data,
          },
          {
            region: 'bottomStrip',
            mimeType: 'image/webp',
            base64Data: FULL_CARD_CROP.base64Data,
          },
        ],
      },
    } as unknown as Request;

    // Even if Gemini fails inside upload, quota is only consumed once
    const {res} = createMockResponse();
    await uploadHandler(req, res);
    expect(mockConsumeOrgScanQuota).toHaveBeenCalledTimes(1);

    // Verify blended cost + escalation rate calculation across 10 scans (2 escalated = 20%)
    const events: ScanTelemetryEvent[] = [];
    for (let i = 0; i < 10; i += 1) {
      events.push({
        pass: 'primary',
        scanId: `scan-${i}`,
        model: 'gemini-3.1-flash-lite',
        pass1Model: 'gemini-3.1-flash-lite',
        pass2Model: null,
        promptTokens: 320,
        candidateTokens: 60,
        totalTokens: 380,
        mediaResolution: 'single_crop',
        latencyMs: 420,
        estimatedCostUsd: estimateGeminiCostUsd({
          model: 'gemini-3.1-flash-lite',
          promptTokens: 320,
          candidateTokens: 60,
        }),
        catalogMatched: i >= 2,
      });
      if (i < 2) {
        events.push({
          pass: 'escalation',
          scanId: `scan-${i}`,
          model: 'gemini-3-flash-preview',
          pass1Model: 'gemini-3.1-flash-lite',
          pass2Model: 'gemini-3-flash-preview',
          promptTokens: 680,
          candidateTokens: 120,
          totalTokens: 800,
          mediaResolution: 'dual_crop_roi',
          latencyMs: 780,
          estimatedCostUsd: estimateGeminiCostUsd({
            model: 'gemini-3-flash-preview',
            promptTokens: 680,
            candidateTokens: 120,
          }),
          catalogMatched: true,
        });
      }
    }

    const summary = summarizeBatchScanTelemetry(events);
    expect(summary.scanCount).toBe(10);
    expect(summary.escalationCount).toBe(2);
    expect(summary.escalationRatePct).toBe(20);
    const expectedTotalCost = Number(
      events.reduce((acc, e) => acc + e.estimatedCostUsd, 0).toFixed(6),
    );
    expect(summary.totalEstimatedCostUsd).toBe(expectedTotalCost);
    expect(summary.avgCostPerScanUsd).toBe(
      Number((expectedTotalCost / 10).toFixed(6)),
    );
  });

  it('6. finish_ambiguous, language_uncertain, poor_image_quality, and catalog-verified low_confidence do NOT trigger Pass 2', async () => {
    const cases: Array<{
      label: string;
      rawJson: GeminiPassCallResponse['rawJson'];
      expectedFinishReview: boolean;
    }> = [
      {
        label: 'finish_ambiguous',
        rawJson: {
          game: 'Magic: The Gathering',
          cardName: 'Guide of Souls',
          setName: 'Modern Horizons 3',
          printed_set_code: 'MH3',
          printed_card_number: '029',
          setCode: 'MH3',
          collectorNumber: '029',
          rarity: 'Rare',
          year: 2024,
          finish: 'unknown',
          language: 'EN',
          languageConfidence: 95,
          conditionEstimate: 'NM',
          imageQuality: 'good',
          confidence: 0.92,
        },
        expectedFinishReview: true,
      },
      {
        label: 'language_uncertain',
        rawJson: {
          game: 'Magic: The Gathering',
          cardName: 'Guide of Souls',
          setName: 'Modern Horizons 3',
          printed_set_code: 'MH3',
          printed_card_number: '029',
          setCode: 'MH3',
          collectorNumber: '029',
          rarity: 'Rare',
          year: 2024,
          finish: 'normal',
          language: 'UNKNOWN',
          languageConfidence: 40,
          conditionEstimate: 'NM',
          imageQuality: 'good',
          confidence: 0.92,
        },
        expectedFinishReview: false,
      },
      {
        label: 'poor_image_quality',
        rawJson: {
          game: 'Magic: The Gathering',
          cardName: 'Guide of Souls',
          setName: 'Modern Horizons 3',
          printed_set_code: 'MH3',
          printed_card_number: '029',
          setCode: 'MH3',
          collectorNumber: '029',
          rarity: 'Rare',
          year: 2024,
          finish: 'normal',
          language: 'EN',
          languageConfidence: 95,
          conditionEstimate: 'NM',
          imageQuality: 'glare',
          confidence: 0.92,
          diagnosticReason: 'Glare on artwork.',
        },
        expectedFinishReview: true,
      },
      {
        label: 'catalog_verified_low_confidence',
        rawJson: {
          game: 'Magic: The Gathering',
          cardName: 'Guide of Souls',
          setName: 'Modern Horizons 3',
          printed_set_code: 'MH3',
          printed_card_number: '029',
          setCode: 'MH3',
          collectorNumber: '029',
          rarity: 'Rare',
          year: 2024,
          finish: 'normal',
          language: 'EN',
          languageConfidence: 95,
          conditionEstimate: 'NM',
          imageQuality: 'good',
          confidence: 0.58, // Low self-reported confidence, but catalog matches!
        },
        expectedFinishReview: false,
      },
    ];

    const catalogLookup = vi.fn<CatalogLookupFn>(async () => ({
      game: 'Magic: The Gathering',
      setCode: 'MH3',
      collectorNumber: '029',
      cardName: 'Guide of Souls',
      setName: 'Modern Horizons 3',
      rarity: 'Rare',
      year: 2024,
      allowedFinishes: ['normal', 'holo'],
      marketPrice: 5.5,
    }));

    for (const c of cases) {
      const invokeGeminiPass = vi.fn(
        async (): Promise<GeminiPassCallResponse> => ({
          rawJson: c.rawJson,
          usageMetadata: {promptTokenCount: 300, candidatesTokenCount: 60},
        }),
      );

      const result = await analyzeCardCropsWithGemini({
        crops: [FULL_CARD_CROP],
        useSingleCropPass1: true,
        invokeGeminiPass,
        catalogLookup,
      });

      expect(invokeGeminiPass, c.label).toHaveBeenCalledTimes(1);
      expect(result.scanMeta?.modelUsed, c.label).toBe('pass1');
      expect(result.scanMeta?.escalationReason, c.label).toBeNull();
      expect(result.scanMeta?.catalogMatched, c.label).toBe(true);
      expect(result.needsFinishReview, c.label).toBe(c.expectedFinishReview);
    }
  });
});

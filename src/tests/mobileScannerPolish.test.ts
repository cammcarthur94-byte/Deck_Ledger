import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {Request, Response} from 'express';
import {
  GeminiScannerError,
  parseGeminiJsonSafely,
  runWithConcurrencyAndBackoff,
} from '@/src/lib/gemini/server';
import {evaluateCatalogCrossCheck} from '@/src/lib/scanning/catalogVerifier';
import {analyzeFrameQualityData} from '@/src/lib/scanning/frameQualityGate';
import {computeTopTitleBarSourceRect} from '@/src/lib/scanning/reticleCrop';
import {computeRetryDelayMs} from '@/src/lib/scanning/mobileUploadQueueDb';
import {
  createPairingSession,
  listBatchScanItems,
  resetPairingStoreForTest,
  upsertInMemoryBatchScanItem,
} from '@/src/lib/scanning/pairingStore';

vi.mock('@/src/lib/marketplaces/serverClient', () => ({
  getServiceSupabase: () => null,
}));

import itemHandler from '@/server-api/scans/item';

function createMockRes() {
  const state: {statusCode: number; body: unknown} = {statusCode: 200, body: null};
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

function makeRgbaFrame(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number],
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const [r, g, b] = fill(x, y);
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

describe('Mobile Scanner Quality Gate, Retry Backoff & Item Actions', () => {
  beforeEach(() => {
    resetPairingStoreForTest();
  });

  it('passes sharp, well-exposed frames without glare', () => {
    const rgba = makeRgbaFrame(32, 32, (x, y) =>
      (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0
        ? [180, 140, 110]
        : [90, 70, 55],
    );
    const report = analyzeFrameQualityData(rgba, 32, 32);
    expect(report.ok).toBe(true);
    expect(report.issue).toBeNull();
  });

  it('flags heavy glare hotspots on sleeved/foil cards', () => {
    const rgba = makeRgbaFrame(32, 32, (x, y) =>
      y < 10 ? [252, 252, 252] : (x + y) % 2 === 0 ? [160, 120, 90] : [70, 50, 40],
    );
    const report = analyzeFrameQualityData(rgba, 32, 32);
    expect(report.ok).toBe(false);
    expect(report.issue).toBe('glare');
    expect(report.message).toMatch(/Glare detected/i);
  });

  it('flags underexposed dark frames', () => {
    const rgba = makeRgbaFrame(32, 32, (x, y) =>
      (x + y) % 2 === 0 ? [28, 28, 28] : [12, 12, 12],
    );
    const report = analyzeFrameQualityData(rgba, 32, 32);
    expect(report.ok).toBe(false);
    expect(report.issue).toBe('underexposed');
  });

  it('flags extremely blurry flat frames with hardReject and hold-steady message', () => {
    const rgba = makeRgbaFrame(32, 32, () => [128, 124, 118]);
    const report = analyzeFrameQualityData(rgba, 32, 32);
    expect(report.ok).toBe(false);
    expect(report.issue).toBe('blurry');
    expect(report.hardReject).toBe(true);
    expect(report.message).toBe('Photo is blurry — hold steady and fill the frame');
  });

  it('computes capped exponential backoff for offline/transient retries', () => {
    expect(computeRetryDelayMs(1)).toBe(1500);
    expect(computeRetryDelayMs(2)).toBe(3000);
    expect(computeRetryDelayMs(3)).toBe(6000);
    expect(computeRetryDelayMs(10)).toBe(20000);
  });

  it('updates condition/status and deletes mis-scanned items via /api/scans/item', async () => {
    const session = await createPairingSession({orgId: 'org-1', batchId: 'batch-1'});
    upsertInMemoryBatchScanItem('batch-1', {
      id: 'item-1',
      org_id: 'org-1',
      session_id: 'batch-1',
      batch_id: 'batch-1',
      inventory_item_id: null,
      assigned_bin_id: null,
      category: 'Pokemon',
      title: 'Charizard ex',
      set_name: 'Obsidian Flames',
      card_number: '125/197',
      condition: 'NM',
      confidence: 0.96,
      estimated_price: 42.5,
      status: 'matched',
      diagnostic_reason: null,
      raw_ai_payload: {},
      image_url: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const patchRes = createMockRes();
    await itemHandler(
      {
        method: 'PATCH',
        body: {
          pairingToken: session.pairing_token,
          itemId: 'item-1',
          condition: 'LP',
          status: 'manual_review',
        },
      } as unknown as Request,
      patchRes.res,
    );
    expect(patchRes.state.statusCode).toBe(200);
    const batchItems = await listBatchScanItems({batchId: 'batch-1'});
    const updated = batchItems.find((i) => i.id === 'item-1');
    expect(updated?.condition).toBe('LP');
    expect(updated?.status).toBe('manual_review');

    const delRes = createMockRes();
    await itemHandler(
      {
        method: 'DELETE',
        body: {
          pairingToken: session.pairing_token,
          itemId: 'item-1',
        },
      } as unknown as Request,
      delRes.res,
    );
    expect(delRes.state.statusCode).toBe(200);
  });

  it('computes top title bar ROI crop and retries transient malformed JSON cleanly', async () => {
    const titleRect = computeTopTitleBarSourceRect({sx: 100, sy: 50, sw: 500, sh: 700});
    expect(titleRect).toEqual({sx: 100, sy: 50, sw: 500, sh: 126});

    const parsed = parseGeminiJsonSafely<{cardName: string}>(
      '```json\n{"cardName":"Pikachu ex"}\n```',
    );
    expect(parsed.cardName).toBe('Pikachu ex');

    let attempts = 0;
    const out = await runWithConcurrencyAndBackoff(
      async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new GeminiScannerError('Gemini returned malformed JSON', 502);
        }
        return {ok: true};
      },
      {
        maxRetries: 1,
        baseDelayMs: 1,
        sleepFn: async () => {},
        retryOnError: (err) => err instanceof GeminiScannerError && err.status === 502,
      },
    );
    expect(attempts).toBe(2);
    expect(out.ok).toBe(true);
  });

  it('rejects hallucinated (title, set_name, card_number) mismatch and surfaces real catalog printings', () => {
    const crossCheck = evaluateCatalogCrossCheck({
      cardName: "Gladion's Final Battle",
      setCode: 'TEF',
      collectorNumber: '158/162',
      confidence: 0.91,
      needsFinishReview: false,
      hasMarketQuote: true,
      catalogVerification: {
        matched: false,
        source: 'supabase_cache',
        record: {
          game: 'Pokémon',
          setCode: 'TEF',
          setName: 'Temporal Forces',
          collectorNumber: '158/162',
          cardName: 'Unrelated Trainer Card',
          rarity: 'Uncommon',
          year: 2024,
          language: 'EN',
          marketPrice: 0.25,
          allowedFinishes: ['normal'],
        },
        mismatchReason: 'set_number_name_mismatch',
        priceStale: false,
      },
      candidatePrintings: [
        {
          cardName: "Gladion's Final Battle",
          setCode: 'ME05',
          setName: 'ME05: Pitch Black',
          collectorNumber: '108/084',
          rarity: 'Secret Rare',
          finish: 'holo',
          marketPrice: 18.5,
          source: 'card_catalog_cache',
        },
      ],
    });

    expect(crossCheck.status).toBe('needs_review');
    expect(crossCheck.diagnosticReason).toBe('set_number_name_mismatch');
    expect(crossCheck.clearHallucinatedSetNumber).toBe(true);
    expect(crossCheck.candidatePrintings.some((c) => c.collectorNumber === '108/084')).toBe(
      true,
    );
  });
});

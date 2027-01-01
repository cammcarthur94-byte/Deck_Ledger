import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  clearVisualThumbnailCache,
  fetchReferenceThumbnails,
  getReferenceThumbnailUrls,
  isUsableHttpsImageUrl,
  rewriteTcgplayerThumbnailUrl,
  runVisualTieBreaker,
  shouldRunVisualTieBreaker,
  type VisualTieBreakerInvokeRequest,
} from '../../server-api/scans/visualTieBreaker';
import type {CandidatePrinting, GeminiCardScanResult} from '@/src/lib/scanning/classification';

function makeCrop() {
  return {
    region: 'full' as const,
    mimeType: 'image/webp' as const,
    base64Data: 'U0NBTg==',
    width: 600,
    height: 840,
    byteLength: 4,
  };
}

function makePass1(overrides: Partial<GeminiCardScanResult> = {}): GeminiCardScanResult {
  return {
    game: 'Pokémon',
    cardName: 'Charizard ex',
    setName: 'Paldean Fates',
    setCode: 'PAF',
    collectorNumber: '232/091',
    rarity: 'Special Illustration Rare',
    finish: 'holo',
    allowedFinishes: ['holo', 'etched'],
    autoLocked: true,
    needsFinishReview: false,
    language: 'EN',
    year: 2024,
    conditionEstimate: 'NM',
    imageQuality: 'good',
    confidence: 0.72,
    identifiersRead: {
      setSymbolDescription: null,
      setCodeLocation: null,
      rarityIndicatorDescription: null,
      copyrightLine: null,
      foilCueDescription: null,
    },
    diagnosticReason: '',
    ...overrides,
  };
}

const candidates: CandidatePrinting[] = [
  {
    catalogId: 'sv04.5-232',
    cardName: 'Charizard ex',
    setCode: 'PAF',
    setName: 'Paldean Fates',
    collectorNumber: '232/091',
    rarity: 'Special Illustration Rare',
    finish: 'holo',
    language: 'EN',
    imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/111_in_1000x1000.jpg',
    marketPrice: 118,
    source: 'card_catalog_cache',
  },
  {
    catalogId: 'sv03.5-006',
    cardName: 'Charizard ex',
    setCode: 'MEW',
    setName: '151',
    collectorNumber: '006/165',
    rarity: 'Double Rare',
    finish: 'holo',
    language: 'EN',
    imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/222_in_400x400.jpg',
    marketPrice: 9.5,
    source: 'card_catalog_cache',
  },
  {
    catalogId: 'svp-044',
    cardName: 'Charizard ex',
    setCode: 'SVP',
    setName: 'Scarlet & Violet Promo',
    collectorNumber: '044',
    rarity: 'Promo',
    finish: 'holo',
    language: 'EN',
    imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/333_in_1000x1000.jpg',
    marketPrice: 21,
    source: 'card_catalog_cache',
  },
];

function imageResponse(): Response {
  return new Response(new Uint8Array([1, 2, 3, 4, 5]), {
    status: 200,
    headers: {'content-type': 'image/jpeg', 'content-length': '5'},
  });
}

describe('Level 1 visual tie-breaker', () => {
  beforeEach(() => clearVisualThumbnailCache());
  afterEach(() => {
    vi.restoreAllMocks();
    clearVisualThumbnailCache();
  });

  it('skip fast path: high-confidence single exact match never fetches thumbnails or calls Gemini', async () => {
    const exactCandidate: CandidatePrinting[] = [candidates[0]];
    const pass1 = makePass1({confidence: 0.96});
    expect(shouldRunVisualTieBreaker(pass1, exactCandidate)).toBe(false);

    const fetchSpy = vi.fn();
    const invokeSpy = vi.fn();
    const outcome = await runVisualTieBreaker({
      pass1,
      candidates: exactCandidate,
      scanCrops: [makeCrop()],
      fetchImpl: fetchSpy as unknown as typeof fetch,
      invokeComparison: invokeSpy,
    });
    expect(outcome.used).toBe(false);
    expect(outcome.selectedCandidate).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(invokeSpy).not.toHaveBeenCalled();
  });

  it('trigger & rescue: multi-printing list sends labeled candidates and adopts selected set, number, image and price', async () => {
    const pass1 = makePass1({confidence: 0.72, setName: null, setCode: 'POK'});
    expect(shouldRunVisualTieBreaker(pass1, candidates)).toBe(true);

    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      requestedUrls.push(String(url));
      return imageResponse();
    });
    const invokeSpy = vi.fn(async (req: VisualTieBreakerInvokeRequest) => {
      expect(req.candidates.length).toBe(3);
      expect(req.candidates.map((c) => c.label)).toEqual([
        'Candidate A',
        'Candidate B',
        'Candidate C',
      ]);
      expect(req.candidates[1].metadata.id).toBe('sv03.5-006');
      expect(req.candidates[1].metadata.card_number).toBe('006/165');
      expect(req.scanImage.mimeType).toBe('image/webp');
      return {
        rawJson: {
          selectedCandidateId: 'sv03.5-006',
          confidence: 0.91,
          languageMatches: true,
          visualReasoning: 'Matches Candidate B alt-art pose and 006/165 number.',
          observedFinish: 'Holo',
        },
        usageMetadata: {promptTokenCount: 1000, candidatesTokenCount: 30},
      };
    });

    const outcome = await runVisualTieBreaker({
      pass1,
      candidates,
      scanCrops: [makeCrop()],
      fetchImpl: fetchMock as unknown as typeof fetch,
      invokeComparison: invokeSpy,
    });

    expect(requestedUrls[0]).toContain('_200w.jpg');
    expect(outcome.used).toBe(true);
    expect(outcome.reason).toBe('visual_tiebreaker_match');
    expect(outcome.selectedCandidate).toMatchObject({
      catalogId: 'sv03.5-006',
      setCode: 'MEW',
      setName: '151',
      collectorNumber: '006/165',
      imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/222_in_400x400.jpg',
      marketPrice: 9.5,
    });
    expect(outcome.selectedCandidateId).toBe('sv03.5-006');
    expect(outcome.observedFinish).toBe('holo');
  });

  it('NONE / language mismatch guard: null selection or JP-vs-EN language mismatch preserves Pass 1 fields', async () => {
    const fetchMock = vi.fn(async () => imageResponse());

    const noMatch = await runVisualTieBreaker({
      pass1: makePass1({confidence: 0.7}),
      candidates,
      scanCrops: [makeCrop()],
      fetchImpl: fetchMock as unknown as typeof fetch,
      invokeComparison: async () => ({
        rawJson: {
          selectedCandidateId: null,
          confidence: 0.3,
          languageMatches: true,
          visualReasoning: 'Artwork does not match any candidate.',
          observedFinish: null,
        },
      }),
    });
    expect(noMatch.used).toBe(true);
    expect(noMatch.reason).toBe('visual_tiebreaker_no_match');
    expect(noMatch.selectedCandidate).toBeNull();

    const jpPass1 = makePass1({language: 'JP', confidence: 0.7});
    const languageMismatch = await runVisualTieBreaker({
      pass1: jpPass1,
      candidates,
      scanCrops: [makeCrop()],
      fetchImpl: fetchMock as unknown as typeof fetch,
      invokeComparison: async () => ({
        rawJson: {
          selectedCandidateId: 'sv04.5-232',
          confidence: 0.95,
          languageMatches: false,
          visualReasoning: 'JP printed card does not match EN candidate language.',
          observedFinish: null,
        },
      }),
    });
    expect(languageMismatch.used).toBe(true);
    expect(languageMismatch.reason).toBe('language_mismatch');
    expect(languageMismatch.selectedCandidate).toBeNull();
    expect(jpPass1.language).toBe('JP');
    expect(jpPass1.setCode).toBe('PAF');
    expect(jpPass1.collectorNumber).toBe('232/091');

    // Even if Gemini says languageMatches=true, a JP scan can never adopt an EN candidate.
    const forcedMismatch = await runVisualTieBreaker({
      pass1: jpPass1,
      candidates,
      scanCrops: [makeCrop()],
      fetchImpl: fetchMock as unknown as typeof fetch,
      invokeComparison: async () => ({
        rawJson: {
          selectedCandidateId: 'sv04.5-232',
          confidence: 0.95,
          languageMatches: true,
          visualReasoning: 'Wrongly claimed language match.',
          observedFinish: null,
        },
      }),
    });
    expect(forcedMismatch.reason).toBe('language_mismatch');
    expect(forcedMismatch.selectedCandidate).toBeNull();
  });

  it('resilience: timed-out or 404 thumbnails drop cleanly; all failures skip without throwing', async () => {
    const partialFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('111_in_')) return new Response(null, {status: 404});
      if (String(url).includes('222_in_')) {
        return new Promise<Response>((_resolve, reject) => {
          setTimeout(() => reject(Object.assign(new Error('Aborted'), {name: 'AbortError'})), 5);
        });
      }
      return imageResponse();
    });
    const invokeSpy = vi.fn(async () => ({
      rawJson: {
        selectedCandidateId: 'svp-044',
        confidence: 0.9,
        languageMatches: true,
        visualReasoning: 'Promo matches.',
        observedFinish: null,
      },
    }));
    const partial = await runVisualTieBreaker({
      pass1: makePass1({confidence: 0.7}),
      candidates,
      scanCrops: [makeCrop()],
      fetchImpl: partialFetch as unknown as typeof fetch,
      invokeComparison: invokeSpy,
    });
    expect(partial.used).toBe(true);
    expect(partial.selectedCandidate?.catalogId).toBe('svp-044');
    expect(invokeSpy).toHaveBeenCalledTimes(1);
    const sentReq = (invokeSpy.mock.calls[0] as unknown as [unknown])[0] as {
      candidates: Array<{label: string}>;
    };
    expect(sentReq.candidates.map((c) => c.label)).toEqual(['Candidate C']);

    clearVisualThumbnailCache();
    const allFail = vi.fn(async () => new Response(null, {status: 404}));
    const allFailInvoke = vi.fn();
    const outcome = await runVisualTieBreaker({
      pass1: makePass1({confidence: 0.7}),
      candidates,
      scanCrops: [makeCrop()],
      fetchImpl: allFail as unknown as typeof fetch,
      invokeComparison: allFailInvoke,
    });
    expect(outcome.used).toBe(false);
    expect(outcome.reason).toBe('no_reference_images');
    expect(outcome.selectedCandidate).toBeNull();
    expect(allFailInvoke).not.toHaveBeenCalled();
  });

  it('downscales TCGplayer thumbnails first and rejects non-HTTPS or private URLs', async () => {
    expect(
      rewriteTcgplayerThumbnailUrl(
        'https://tcgplayer-cdn.tcgplayer.com/product/123_in_1000x1000.jpg',
      ),
    ).toBe('https://tcgplayer-cdn.tcgplayer.com/product/123_in_200w.jpg');
    expect(
      getReferenceThumbnailUrls(
        'https://tcgplayer-cdn.tcgplayer.com/product/123_in_400x400.jpg',
      )[0],
    ).toBe('https://tcgplayer-cdn.tcgplayer.com/product/123_in_200w.jpg');

    expect(isUsableHttpsImageUrl('http://tcgplayer-cdn.tcgplayer.com/product/1.jpg')).toBe(false);
    expect(isUsableHttpsImageUrl('https://localhost/card.jpg')).toBe(false);
    expect(isUsableHttpsImageUrl('https://127.0.0.1/card.jpg')).toBe(false);
    expect(isUsableHttpsImageUrl('https://10.0.0.5/card.jpg')).toBe(false);
    expect(isUsableHttpsImageUrl('https://192.168.1.20/card.jpg')).toBe(false);
    expect(isUsableHttpsImageUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isUsableHttpsImageUrl('https://[::1]/card.jpg')).toBe(false);
    expect(isUsableHttpsImageUrl('https://tcgplayer-cdn.tcgplayer.com/product/1.jpg')).toBe(true);

    const fetchMock = vi.fn(async () => imageResponse());
    const loaded = await fetchReferenceThumbnails({
      candidates: [
        ...candidates.slice(0, 1),
        {
          ...candidates[1],
          catalogId: 'ssrf',
          imageUrl: 'http://127.0.0.1/private.jpg',
        },
      ],
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(loaded).toHaveLength(1);
    expect(loaded[0].requestedUrl).toContain('_200w.jpg');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Cached thumbnail should not trigger a second fetch.
    const again = await fetchReferenceThumbnails({
      candidates: candidates.slice(0, 1),
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(again).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

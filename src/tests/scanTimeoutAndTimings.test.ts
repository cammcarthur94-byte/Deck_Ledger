import {describe, expect, it, vi} from 'vitest';
import {
  analyzeCardCropsWithGemini,
  resolveCatalogAndVisualVerification,
  runSideBySideVisualChoicePass2,
  runWithConcurrencyAndBackoff,
  withSoftTimeout,
} from '@/src/lib/gemini/server';
import type {GeminiCardScanResult} from '@/src/lib/scanning/classification';

function makePass1Result(overrides: Partial<GeminiCardScanResult> = {}): GeminiCardScanResult {
  return {
    game: 'Pokémon',
    cardName: 'Pikachu',
    setName: '151',
    setCode: 'MEW',
    collectorNumber: '025/165',
    cardNumberNumerator: '025',
    cardNumberDenominator: '165',
    rarity: 'Common',
    finish: 'normal',
    allowedFinishes: ['normal', 'reverse_holo'],
    autoLocked: false,
    needsFinishReview: false,
    language: 'EN',
    languageConfidence: 95,
    year: 2023,
    conditionEstimate: 'Near Mint',
    imageQuality: 'good',
    confidence: 0.65,
    diagnosticReason: '',
    identifiersRead: {
      setSymbolDescription: 'G',
      setCodeLocation: 'bottom-left',
      rarityIndicatorDescription: 'black circle',
      copyrightLine: '2023 Pokémon',
      foilCueDescription: 'matte',
    },
    ...overrides,
  };
}

describe('scan timeout decoupling & step timings', () => {
  it('withSoftTimeout returns value when settled before timeout and fallback when exceeded', async () => {
    const fast = await withSoftTimeout(Promise.resolve('ok'), 200, 'fallback', 'fast');
    expect(fast).toBe('ok');

    const slow = await withSoftTimeout(
      new Promise<string>((resolve) => setTimeout(() => resolve('late'), 250)),
      20,
      'fallback',
      'slow',
    );
    expect(slow).toBe('fallback');
  });

  it('caps retry backoff delay at 2000ms in runWithConcurrencyAndBackoff', async () => {
    const delays: number[] = [];
    let attempts = 0;
    const result = await runWithConcurrencyAndBackoff(
      async () => {
        attempts += 1;
        if (attempts <= 3) {
          throw new Error('HTTP 429 rate limit');
        }
        return 'ok';
      },
      {
        maxRetries: 3,
        baseDelayMs: 1000,
        sleepFn: async (ms) => {
          delays.push(ms);
        },
      },
    );

    expect(result).toBe('ok');
    expect(delays.length).toBe(3);
    expect(Math.max(...delays)).toBeLessThanOrEqual(2000);
  });

  it('returns per-step timings and falls back gracefully to Needs Review — Slow response when Pass 2 times out', async () => {
    const slowVisualInvoker = vi.fn(
      () =>
        new Promise<{
          rawJson: {selectedCandidateIndex: number; confidence: number; reason: string};
          usage: {inputTokens: number; outputTokens: number; thoughtsTokens: number};
        }>((resolve) =>
          setTimeout(
            () =>
              resolve({
                rawJson: {selectedCandidateIndex: 1, confidence: 0.95, reason: 'late'},
                usage: {inputTokens: 10, outputTokens: 10, thoughtsTokens: 0},
              }),
            250,
          ),
        ),
    );

    const out = await resolveCatalogAndVisualVerification({
      result: makePass1Result({
        cardName: 'Charizard',
        setCode: 'INVALID',
        collectorNumber: '999/165',
        confidence: 0.6,
      }),
      crops: [
        {
          region: 'full',
          mimeType: 'image/webp',
          base64Data: 'AAAA',
          byteLength: 4,
        },
      ],
      route: 'test/scan',
      visualChoiceInvoker: slowVisualInvoker,
      catalogTimeoutMs: 500,
      pass2TimeoutMs: 25,
    });

    expect(out.timings).toBeDefined();
    expect(typeof out.timings.catalogAndSanityMs).toBe('number');
    expect(typeof out.timings.pass2VisualChoiceMs).toBe('number');
    expect(out.result.verificationMethod).toBe('needs_review');
    expect(out.result.catalogVerified).toBe(false);
    // If candidates were found and Pass 2 timed out, diagnosticReason is set to Needs Review — Slow response
    if (slowVisualInvoker.mock.calls.length > 0) {
      expect(out.result.diagnosticReason).toBe('Needs Review — Slow response');
    }
  });

  it('defaults runWithConcurrencyAndBackoff to at most 1 fast retry <= 1000ms and aborts on signal', async () => {
    const delays: number[] = [];
    let attempts = 0;
    await expect(
      runWithConcurrencyAndBackoff(
        async () => {
          attempts += 1;
          throw Object.assign(new Error('429 rate limit'), {status: 429});
        },
        {
          sleepFn: async (ms) => {
            delays.push(ms);
          },
        },
      ),
    ).rejects.toThrow('429 rate limit');

    expect(attempts).toBe(2); // 1 initial + at most 1 retry
    expect(delays.length).toBe(1);
    expect(delays[0]).toBeLessThanOrEqual(1000);

    const controller = new AbortController();
    controller.abort(new Error('aborted early'));
    await expect(
      runWithConcurrencyAndBackoff(async () => 'never', {signal: controller.signal}),
    ).rejects.toThrow('aborted early');
  });

  it('skips Pass 2 visual choice if candidate image download exceeds 4s timeout', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(Object.assign(new Error('Aborted'), {name: 'AbortError'})),
            {once: true},
          );
        }),
    ) as unknown as typeof fetch;

    const invokerSpy = vi.fn();
    try {
      const res = await runSideBySideVisualChoicePass2({
        scanCrops: [
          {
            region: 'full',
            mimeType: 'image/webp',
            base64Data: 'AAAA',
            byteLength: 4,
          },
        ],
        candidates: [
          {
            catalogId: 'c1',
            cardName: 'Pikachu',
            setCode: 'MEW',
            setName: '151',
            collectorNumber: '025/165',
            rarity: 'Common',
            finish: 'normal',
            language: 'EN',
            imageUrl: 'https://example.com/slow1.webp',
            marketPrice: 1,
            source: 'tcgdex',
          },
          {
            catalogId: 'c2',
            cardName: 'Pikachu',
            setCode: 'SVI',
            setName: 'Scarlet & Violet',
            collectorNumber: '065/198',
            rarity: 'Common',
            finish: 'normal',
            language: 'EN',
            imageUrl: 'https://example.com/slow2.webp',
            marketPrice: 1,
            source: 'tcgdex',
          },
        ],
        game: 'Pokémon',
        cardName: 'Pikachu',
        imageDownloadTimeoutMs: 30,
        pass2TimeoutMs: 200,
        invoker: invokerSpy,
      });

      expect(res.skippedPass2).toBe(true);
      expect(res.selectedCandidate).toBeNull();
      expect(invokerSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('saves partial Pass 1 result when Pass 2 times out, and throws only when Pass 1 fails', async () => {
    const pass1Payload = {
      game: 'Pokémon',
      cardName: 'Gengar',
      setName: 'Unknown Set',
      setCode: 'ZZZ',
      collectorNumber: '094/165',
      rarity: 'Rare',
      year: 2023,
      finish: 'normal',
      language: 'EN',
      languageConfidence: 95,
      conditionEstimate: 'Near Mint',
      imageQuality: 'good',
      confidence: 0.6,
      diagnosticReason: null,
      identifiersRead: null,
    };

    const partialResult = await analyzeCardCropsWithGemini({
      crops: [{region: 'full', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4}],
      pass1TimeoutMs: 200,
      pass2TimeoutMs: 25,
      catalogLookup: async () => null,
      invokeGeminiPass: async (req) => {
        if (req.pass === 'pass1') {
          return {rawJson: pass1Payload};
        }
        return new Promise((resolve) =>
          setTimeout(() => resolve({rawJson: pass1Payload}), 200),
        );
      },
    });

    expect(partialResult.cardName).toBe('Gengar');
    expect(partialResult.verificationMethod).toBe('needs_review');
    expect(partialResult.diagnosticReason).toBe('Needs Review — Slow response');

    await expect(
      analyzeCardCropsWithGemini({
        crops: [{region: 'full', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4}],
        pass1TimeoutMs: 25,
        invokeGeminiPass: async () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({rawJson: pass1Payload}), 200),
          ),
      }),
    ).rejects.toThrow(/timed out/i);
  });
});

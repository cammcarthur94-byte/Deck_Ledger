import {describe, expect, it, vi} from 'vitest';
import {
  resolveCatalogAndVisualVerification,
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
});

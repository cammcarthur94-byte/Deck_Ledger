import {describe, expect, it, vi} from 'vitest';
import {
  assessLowerCardQuality,
  computeTargetImageDimensions,
} from '@/src/lib/scanning/cropRegions';
import {validateScanPayload} from '@/src/lib/scanning/requestValidation';
import {
  loadPokemonSymbolBase64,
  POKEMON_SET_SYMBOLS,
} from '@/src/lib/scanning/pokemonSetSymbols';
import {runWithConcurrencyAndBackoff} from '@/src/lib/gemini/server';

describe('pipeline upgrades: image prep, symbol tracing, idempotency & backoff', () => {
  it('computeTargetImageDimensions caps long edge to 1400px without upscaling small photos', () => {
    const oversized = computeTargetImageDimensions(4032, 3024);
    expect(oversized.resized).toBe(true);
    expect(Math.max(oversized.width, oversized.height)).toBe(1400);
    expect(oversized.width).toBe(1400);
    expect(oversized.height).toBe(1050);

    const portrait = computeTargetImageDimensions(2400, 3200);
    expect(portrait.resized).toBe(true);
    expect(portrait.height).toBe(1400);
    expect(portrait.width).toBe(1050);

    const alreadyCompact = computeTargetImageDimensions(900, 1260);
    expect(alreadyCompact.resized).toBe(false);
    expect(alreadyCompact.width).toBe(900);
    expect(alreadyCompact.height).toBe(1260);
  });

  it('assessLowerCardQuality flags severe glare in lower card band without blocking', () => {
    const w = 40;
    const h = 40;
    const glared = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      glared[i * 4] = 250;
      glared[i * 4 + 1] = 250;
      glared[i * 4 + 2] = 250;
      glared[i * 4 + 3] = 255;
    }
    const glareRes = assessLowerCardQuality(glared, w, h);
    expect(glareRes.hasGlare).toBe(true);
    expect(glareRes.warning).toBe('Glare or blur detected — retake for better accuracy');

    const sharp = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const val = (x + y) % 2 === 0 ? 40 : 180;
        sharp[idx] = val;
        sharp[idx + 1] = val;
        sharp[idx + 2] = val;
        sharp[idx + 3] = 255;
      }
    }
    const sharpRes = assessLowerCardQuality(sharp, w, h);
    expect(sharpRes.hasGlare).toBe(false);
    expect(sharpRes.isBlurry).toBe(false);
    expect(sharpRes.warning).toBeNull();
  });

  it('validateScanPayload preserves clientScanId and optional batchHints', () => {
    const res = validateScanPayload({
      mode: 'full_only',
      clientScanId: '11111111-2222-4333-8444-555555555555',
      batchHints: {
        game: 'Pokémon',
        set: 'Scarlet & Violet — 151',
        language: 'EN',
      },
      crops: [
        {
          region: 'full',
          mimeType: 'image/webp',
          base64Data: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
        },
      ],
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.clientScanId).toBe('11111111-2222-4333-8444-555555555555');
      expect(res.data.batchHints).toEqual({
        game: 'Pokémon',
        set: 'Scarlet & Violet — 151',
        language: 'EN',
      });
    }
  });

  it('loadPokemonSymbolBase64 reads a real symbol PNG from disk without ENOENT and warns cleanly on missing file', async () => {
    const firstSymbol = POKEMON_SET_SYMBOLS[0];
    expect(firstSymbol).toBeDefined();
    const loaded = await loadPokemonSymbolBase64(firstSymbol.filename);
    expect(loaded).not.toBeNull();
    expect(loaded?.mimeType).toBe('image/png');
    expect((loaded?.base64Data.length ?? 0) > 20).toBe(true);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = await loadPokemonSymbolBase64('does_not_exist_999.png');
    expect(missing).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('runWithConcurrencyAndBackoff retries transient 503/429 with bounded exponential backoff + jitter', async () => {
    let attempts = 0;
    const delays: number[] = [];
    const result = await runWithConcurrencyAndBackoff(
      async () => {
        attempts += 1;
        if (attempts === 1) {
          const err = new Error('Service Unavailable') as Error & {status?: number};
          err.status = 503;
          throw err;
        }
        return 'ok';
      },
      {
        maxRetries: 1,
        baseDelayMs: 250,
        sleepFn: async (ms) => {
          delays.push(ms);
        },
      },
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(2);
    expect(delays.length).toBe(1);
    expect(delays[0]).toBeGreaterThanOrEqual(250);
    expect(delays[0]).toBeLessThanOrEqual(1000);
  });
});

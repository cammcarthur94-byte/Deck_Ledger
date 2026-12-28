import {describe, expect, it} from 'vitest';
import {
  findUniqueCatalogMatchByNameAndNumber,
  generateNumericOcrVariants,
  validateEraAndReprintCrossCheck,
} from '@/src/lib/scanning/catalogVerifier';
import {computeUniformBorderTrimRect} from '@/src/lib/scanning/cropRegions';

describe('B↔8 OCR, Unique Name+Number Short-Circuit, Era Cross-Check & Mat Trim', () => {
  it('1. generates B->8 OCR lookalike variants and short-circuits on unique name + collectorNumber', async () => {
    const variants = generateNumericOcrVariants('B4/1O2');
    expect(variants).toContain('84/102');

    const unique = await findUniqueCatalogMatchByNameAndNumber({
      game: 'Pokémon',
      cardName: 'Magikarp',
      collectorNumber: '203/193',
    });
    expect(unique?.setCode).toBe('PAL');
    expect(unique?.setName).toBe('Paldea Evolved');
  });

  it('2. catches modern regulation mark mismatches and vintage Base/Base 2/Evolutions copyright+denominator reprints', () => {
    const regMismatch = validateEraAndReprintCrossCheck({
      game: 'Pokémon',
      setCode: 'SVI',
      collectorNumber: '025/198',
      releaseYear: 2023,
      regulationMark: 'D',
    });
    expect(regMismatch.passed).toBe(false);
    expect(regMismatch.reason).toBe('regulation_mark_era_mismatch');

    const bs2 = validateEraAndReprintCrossCheck({
      game: 'Pokémon',
      setCode: 'BS',
      collectorNumber: '4/130',
      releaseYear: 2000,
    });
    expect(bs2.passed).toBe(false);
    expect(bs2.suggestedSetCode).toBe('BS2');

    const evo = validateEraAndReprintCrossCheck({
      game: 'Pokémon',
      setCode: 'BS',
      collectorNumber: '11/108',
      releaseYear: 2016,
    });
    expect(evo.passed).toBe(false);
    expect(evo.suggestedSetCode).toBe('EVO');
  });

  it('3. computeUniformBorderTrimRect trims uniform mat borders with 3% safety margin and skips non-uniform frames', () => {
    const width = 100;
    const height = 100;
    const rgba = new Uint8ClampedArray(width * height * 4);
    // Fill uniform dark mat (20,20,20) outside inner [15..84, 15..84] card (240,240,240)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        const inside = x >= 15 && x <= 84 && y >= 15 && y <= 84;
        const v = inside ? 240 : 20;
        rgba[idx] = v;
        rgba[idx + 1] = v;
        rgba[idx + 2] = v;
        rgba[idx + 3] = 255;
      }
    }

    const trim = computeUniformBorderTrimRect(rgba, width, height, 0.03);
    expect(trim).not.toBeNull();
    // 15px border minus 3px safety margin = 12px
    expect(trim!.x).toBe(12);
    expect(trim!.y).toBe(12);
    expect(trim!.width).toBe(76);
    expect(trim!.height).toBe(76);

    // Non-uniform full-bleed frame returns null
    const fullBleed = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      fullBleed[i * 4] = (i * 37) % 255;
      fullBleed[i * 4 + 1] = (i * 73) % 255;
      fullBleed[i * 4 + 2] = (i * 19) % 255;
      fullBleed[i * 4 + 3] = 255;
    }
    expect(computeUniformBorderTrimRect(fullBleed, width, height)).toBeNull();
  });
});

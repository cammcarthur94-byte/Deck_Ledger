import {describe, expect, it, vi} from 'vitest';
import {
  findNarutoSetByCode,
  formatNarutoRarityFoilPill,
  getNarutoReferenceCandidates,
  loadNarutoReferenceBase64,
  shouldAttachNarutoPass2References,
  toNarutoOcrSkeleton,
} from '@/src/lib/scanning/narutoReferences';

describe('Naruto CCG local reference lookup & OCR normalization', () => {
  it('normalizes OCR lookalikes (O/0, I/1/l, S/5, B/8) and falls back gracefully on unindexed prefixes', () => {
    expect(toNarutoOcrSkeleton('c05')).toBe('COS');
    expect(toNarutoOcrSkeleton('80s')).toBe('BOS');
    expect(toNarutoOcrSkeleton('s0l')).toBe('SOI');

    const cos = findNarutoSetByCode('C05-012');
    expect(cos).not.toBeNull();
    expect(cos?.set_code).toBe('COS');
    expect(cos?.set_name).toBe('Coils of the Snake (Series 2)');

    const s01 = findNarutoSetByCode('501-001');
    expect(s01?.set_code).toBe('S01');

    const s01LowerL = findNarutoSetByCode('S0l-001');
    expect(s01LowerL?.set_code).toBe('S01');

    const bos = findNarutoSetByCode('80S-019');
    expect(bos?.set_code).toBe('BOS');

    const promo = findNarutoSetByCode('N-PR001');
    expect(promo?.set_code).toBe('PR');

    expect(findNarutoSetByCode('XYZ-999')).toBeNull();
    expect(findNarutoSetByCode('')).toBeNull();
    expect(findNarutoSetByCode(null)).toBeNull();
  });

  it('returns an empty array gracefully when references/ is empty and warns on missing PNG read', async () => {
    const candidates = await getNarutoReferenceCandidates({rarity: 'Super Rare'}, 5);
    expect(candidates).toEqual([]);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const loaded = await loadNarutoReferenceBase64('missing_naruto_ref.png');
    expect(loaded).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('gates Pass 2 reference attachment to uncertain rarity or foil treatment', () => {
    expect(
      shouldAttachNarutoPass2References({
        confidence: 0.94,
        rarity: 'Super Rare',
        finish: 'holo',
        needsFinishReview: false,
      }),
    ).toBe(false);

    expect(
      shouldAttachNarutoPass2References({
        confidence: 0.94,
        rarity: 'Unknown',
        finish: 'holo',
        needsFinishReview: false,
      }),
    ).toBe(true);

    expect(
      shouldAttachNarutoPass2References({
        confidence: 0.94,
        rarity: 'Rare',
        finish: 'unknown',
        needsFinishReview: true,
      }),
    ).toBe(true);

    expect(
      formatNarutoRarityFoilPill({
        rarity: 'Super Rare',
        finish: 'holo',
        hintText: 'Gold stamp seal',
      }),
    ).toBe('Super Rare · Gold Stamp');
  });
});

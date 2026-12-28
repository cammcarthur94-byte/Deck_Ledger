import {describe, expect, it, vi} from 'vitest';
import {
  findOnePieceSetByCode,
  formatOnePieceRarityPill,
  getOnePieceReferenceCandidates,
  loadOnePieceReferenceBase64,
  normalizeOnePieceCardCode,
  shouldAttachOnePieceReferencesInPass2,
  shouldShortCircuitOnePiecePass2,
} from '@/src/lib/scanning/onepieceReferences';

describe('One Piece Card Game references, OCR normalization, and Pass 2 gating', () => {
  it('normalizes common OCR swaps in One Piece card codes', () => {
    expect(normalizeOnePieceCardCode('OPO5-042')).toBe('OP05-042');
    expect(normalizeOnePieceCardCode('ST0l-OO1')).toBe('ST01-001');
    expect(normalizeOnePieceCardCode('EBO1-S2')).toBe('EB01-52');
    expect(normalizeOnePieceCardCode('op09 - 119')).toBe('OP09-119');
  });

  it('resolves One Piece sets by card code across OP, ST, EB, PRB, and P prefixes', () => {
    const op05 = findOnePieceSetByCode('OPO5-042');
    expect(op05).not.toBeNull();
    expect(op05?.set_prefix).toBe('OP05');
    expect(op05?.set_name).toBe('Awakening of the New Era');
    expect(op05?.cardNumber).toBe('042');

    const st01 = findOnePieceSetByCode('ST01-001');
    expect(st01?.set_prefix).toBe('ST01');
    expect(st01?.category).toBe('starter_deck');

    const eb01 = findOnePieceSetByCode('EB01-012');
    expect(eb01?.set_prefix).toBe('EB01');

    const prb01 = findOnePieceSetByCode('PRB01-001');
    expect(prb01?.set_prefix).toBe('PRB01');

    const promo = findOnePieceSetByCode('P-001');
    expect(promo?.set_prefix).toBe('P');

    expect(findOnePieceSetByCode('ZZ99-999')).toBeNull();
    expect(findOnePieceSetByCode('')).toBeNull();
  });

  it('returns only existing PNGs on disk from getOnePieceReferenceCandidates and warns on missing file reads', async () => {
    const candidates = getOnePieceReferenceCandidates({rarity: 'Parallel'}, 5);
    expect(Array.isArray(candidates)).toBe(true);
    expect(candidates.length).toBeLessThanOrEqual(5);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = await loadOnePieceReferenceBase64('missing_onepiece_ref_999.png');
    expect(missing).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('gates Pass 2 reference attachment and short-circuits exact high-confidence cardCode + variant matches', () => {
    expect(
      shouldAttachOnePieceReferencesInPass2({
        rarity: 'SR',
        variant: 'Parallel / Alt-Art',
        confidence: 0.9,
      }),
    ).toBe(true);

    expect(
      shouldAttachOnePieceReferencesInPass2({
        rarity: 'SR',
        variant: 'Standard',
        confidence: 0.95,
      }),
    ).toBe(false);

    expect(
      shouldShortCircuitOnePiecePass2({
        game: 'One Piece',
        cardCode: 'OP05-042',
        variant: 'holo',
        rarity: 'SR',
        confidence: 0.92,
        catalogMatched: true,
        sanityPassed: true,
      }),
    ).toBe(true);

    expect(
      shouldShortCircuitOnePiecePass2({
        game: 'One Piece',
        cardCode: 'OP05-042',
        variant: 'holo',
        rarity: 'SR',
        confidence: 0.72,
        catalogMatched: true,
        sanityPassed: true,
      }),
    ).toBe(false);

    expect(
      shouldShortCircuitOnePiecePass2({
        game: 'One Piece',
        cardCode: 'OP05-042',
        variant: null,
        rarity: null,
        confidence: 0.95,
        catalogMatched: true,
        sanityPassed: true,
      }),
    ).toBe(false);
  });

  it('formats concise rarity/variant pills for One Piece cards', () => {
    expect(formatOnePieceRarityPill('Super Rare')).toBe('SR');
    expect(formatOnePieceRarityPill('SEC')).toBe('SEC');
    expect(formatOnePieceRarityPill('SR', 'Parallel Alt-Art')).toBe('Parallel');
    expect(formatOnePieceRarityPill('Manga Rare')).toBe('Manga');
    expect(formatOnePieceRarityPill('Leader')).toBe('L');
    expect(formatOnePieceRarityPill('SP')).toBe('SP');
  });
});

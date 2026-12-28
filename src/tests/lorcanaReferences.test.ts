import {describe, expect, it, vi} from 'vitest';
import {
  findLorcanaSet,
  getLorcanaReferenceCandidates,
  loadLorcanaReferenceBase64,
  shouldAttachLorcanaPass2References,
} from '@/src/lib/scanning/lorcanaReferences';

describe('Disney Lorcana local set lookup & Pass 2 reference gating', () => {
  it('findLorcanaSet resolves bottom-left collector strings, set numbers, and set names locally', () => {
    const set5 = findLorcanaSet('123/204 • EN • 5');
    expect(set5).not.toBeNull();
    expect(set5?.code).toBe('5');
    expect(set5?.name).toBe('Shimmering Skies');

    const set1ByName = findLorcanaSet('The First Chapter');
    expect(set1ByName?.code).toBe('1');

    const missing = findLorcanaSet('999/999 • EN • ZZZ');
    expect(missing).toBeNull();
  });

  it('shouldAttachLorcanaPass2References bypasses Pass 2 when set, number, rarity, and finish are confident', () => {
    expect(
      shouldAttachLorcanaPass2References({
        setCode: '5',
        collectorNumber: '123/204',
        rarity: 'Rare',
        finish: 'normal',
        needsFinishReview: false,
      }),
    ).toBe(false);

    expect(
      shouldAttachLorcanaPass2References({
        setCode: '5',
        collectorNumber: '123/204',
        rarity: null,
        finish: 'unknown',
        needsFinishReview: true,
      }),
    ).toBe(true);
  });

  it('getLorcanaReferenceCandidates returns only existing PNGs on disk and loadLorcanaReferenceBase64 warns on missing file', async () => {
    const candidates = await getLorcanaReferenceCandidates({rarity: 'Enchanted'}, 5);
    expect(Array.isArray(candidates)).toBe(true);
    expect(candidates.length).toBeLessThanOrEqual(5);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = await loadLorcanaReferenceBase64('nonexistent_lorcana_999.png');
    expect(missing).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

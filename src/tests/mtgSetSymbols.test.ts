import {describe, expect, it, vi} from 'vitest';
import {
  findMtgSetSymbol,
  getPreModernMtgSymbolCandidates,
  loadMtgSymbolData,
  shouldAttachMtgSymbolInPass2,
} from '@/src/lib/scanning/mtgSetSymbols';
import {getCardSetIcon} from '@/src/lib/scanning/setIcons';

describe('MTG set symbol lookup, Pass 2 gating, and local SVG loading', () => {
  it('findMtgSetSymbol resolves by exact set code, normalized set name, and returns null on unknown sets', () => {
    const mh3ByCode = findMtgSetSymbol('mh3');
    expect(mh3ByCode).not.toBeNull();
    expect(mh3ByCode?.code).toBe('MH3');
    expect(mh3ByCode?.symbolUrl).toBe('/assets/mtg-symbols/symbols/mh3.svg');

    const mh3ByName = findMtgSetSymbol('Modern Horizons 3');
    expect(mh3ByName?.code).toBe('MH3');

    const missing = findMtgSetSymbol('DOES_NOT_EXIST_XYZ_999');
    expect(missing).toBeNull();

    const icon = getCardSetIcon('Magic: The Gathering', 'MH3', 2024);
    expect(icon?.source).toBe('local_mtg_svg');
    expect(icon?.iconUrl).toBe('/assets/mtg-symbols/symbols/mh3.svg');
  });

  it('getPreModernMtgSymbolCandidates returns at most 5 pre-2015 sets', () => {
    const candidates = getPreModernMtgSymbolCandidates(1999, 5);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.length).toBeLessThanOrEqual(5);
    expect(candidates.every((c) => (c.releaseYear ?? 9999) < 2015)).toBe(true);
  });

  it('shouldAttachMtgSymbolInPass2 skips modern M15+ code-strip cards and triggers for pre-2015 or missing codes', () => {
    expect(
      shouldAttachMtgSymbolInPass2({setCode: 'MH3', year: 2024, collectorNumber: '0142'}),
    ).toBe(false);
    expect(
      shouldAttachMtgSymbolInPass2({setCode: 'LEA', year: 1993, collectorNumber: null}),
    ).toBe(true);
    expect(
      shouldAttachMtgSymbolInPass2({setCode: null, year: 2020, collectorNumber: '100'}),
    ).toBe(true);
  });

  it('loadMtgSymbolData reads a real SVG from disk without ENOENT and warns cleanly on missing file', async () => {
    const mh3 = findMtgSetSymbol('MH3');
    expect(mh3).not.toBeNull();
    const loaded = await loadMtgSymbolData(mh3!.filename);
    expect(loaded).not.toBeNull();
    expect(loaded?.mimeType).toBe('image/svg+xml');
    expect(loaded?.svgText).toContain('<svg');

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = await loadMtgSymbolData('missing_mtg_999.svg');
    expect(missing).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

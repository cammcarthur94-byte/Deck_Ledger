import {describe, expect, it} from 'vitest';
import {
  findPokemonSetSymbol,
  getVintagePokemonSymbolCandidates,
  loadPokemonSymbolBase64,
  POKEMON_SET_SYMBOLS,
} from '@/src/lib/scanning/pokemonSetSymbols';
import {runSideBySideVisualChoicePass2} from '@/src/lib/gemini/server';

describe('Pokémon Set Symbols Reference & Vintage Pass 2 Matching', () => {
  it('1. maps all 198 Pokémon sets to /assets/pokemon-symbols/symbols/... paths', () => {
    expect(POKEMON_SET_SYMBOLS).toHaveLength(198);

    const paf = findPokemonSetSymbol('Paldean Fates', 2024);
    expect(paf?.symbolUrl).toBe('/assets/pokemon-symbols/symbols/021_Paldean_Fates.png');

    const mew = findPokemonSetSymbol('151', 2023);
    expect(mew?.symbolUrl).toBe('/assets/pokemon-symbols/symbols/026_151.png');
  });

  it('2. caps vintage symbol candidates at <= 5 pre-2023 sets', () => {
    const vintage = getVintagePokemonSymbolCandidates(2000, 5);
    expect(vintage.length).toBeGreaterThan(0);
    expect(vintage.length).toBeLessThanOrEqual(5);
    for (const v of vintage) {
      expect(v.releaseYear).not.toBeNull();
      expect(v.releaseYear!).toBeLessThan(2023);
    }
  });

  it('3. loads local set symbol PNGs from disk and attaches them only for vintage Pokémon candidates in Pass 2', async () => {
    const loaded = await loadPokemonSymbolBase64('021_Paldean_Fates.png');
    expect(loaded?.mimeType).toBe('image/png');
    expect(loaded?.base64Data.length).toBeGreaterThan(100);

    let capturedLabels: string[] = [];
    await runSideBySideVisualChoicePass2({
      scanCrops: [
        {
          region: 'full',
          mimeType: 'image/webp',
          base64Data: 'AAAA',
          byteLength: 4,
        },
      ],
      game: 'Pokémon',
      cardName: 'Charizard',
      candidates: [
        {
          cardName: 'Charizard',
          setCode: 'BS2',
          setName: 'Base Set 2',
          collectorNumber: '4/130',
          rarity: 'Holo Rare',
          finish: 'holo',
          year: 2000,
          imageUrl: null,
          marketPrice: 250,
          source: 'local_catalog',
        },
        {
          cardName: 'Charizard ex',
          setCode: 'PAF',
          setName: 'Paldean Fates',
          collectorNumber: '234/091',
          rarity: 'Hyper Rare',
          finish: 'holo',
          year: 2024,
          imageUrl: null,
          marketPrice: 55,
          source: 'local_catalog',
        },
      ],
      invoker: async (req) => {
        capturedLabels = req.parts.map((p) => p.label ?? '');
        return {
          rawJson: {
            selectedCandidateIndex: 1,
            confidence: 0.92,
            reason: 'Base Set 2 symbol matches.',
          },
        };
      },
    });

    expect(capturedLabels).toContain('CANDIDATE_1_SET_SYMBOL');
    expect(capturedLabels).not.toContain('CANDIDATE_2_SET_SYMBOL');
  });
});

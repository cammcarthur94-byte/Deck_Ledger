import {describe, expect, it, vi} from 'vitest';
import {
  extractCardNumberNumerator,
  generateSku,
  resolvePokemonSetDisplayName,
  resolvePokemonTcgdexSetId,
  validateCatalogSanityCheck,
  verifyCardAgainstCatalog,
} from '@/src/lib/scanning/catalogVerifier';
import {resolveFinishLock} from '@/src/lib/scanning/foil-detection';
import {resolveMarketPriceQuote} from '@/src/lib/pricing/router';

describe('Scanning Accuracy, TCGdex Numerator Pricing & EN Ref Fallback', () => {
  it('1. preserves collector numerator without stripping slash into 232091 and maps PAF -> sv04.5', () => {
    expect(extractCardNumberNumerator('232/091')).toBe('232');
    expect(extractCardNumberNumerator('054/165')).toBe('054');
    expect(resolvePokemonTcgdexSetId('PAF')).toBe('sv04.5');
    expect(resolvePokemonTcgdexSetId('MEW')).toBe('sv03.5');
  });

  it('2. auto-upgrades normal to holo on guaranteed foil rarities (SIR, IR, Ultra Rare, ex)', () => {
    const sir = resolveFinishLock({
      game: 'Pokémon',
      rarity: 'Special Illustration Rare',
      cardName: 'Charizard ex',
      rawFinish: 'normal',
      imageQuality: 'good',
    });
    expect(sir.finish).toBe('holo');
    expect(sir.needsFinishReview).toBe(false);

    const ir = resolveFinishLock({
      game: 'Pokémon',
      rarity: 'Illustration Rare',
      cardName: 'Pikachu',
      rawFinish: 'normal',
      imageQuality: 'good',
    });
    expect(ir.finish).toBe('holo');
    expect(ir.needsFinishReview).toBe(false);
  });

  it('3. resolves TCGdex pricing using sv04.5 + numerator 232 (never 232091)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('https://api.tcgdex.net/v2/en/cards/sv04.5-232');
      return new Response(
        JSON.stringify({
          pricing: {
            tcgplayer: {
              holofoil: {marketPrice: 124.5},
            },
          },
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }) as unknown as typeof fetch;

    const res = await resolveMarketPriceQuote(
      {
        game: 'Pokémon',
        setCode: 'PAF',
        cardNumber: '232/091',
        cardName: 'Charizard ex',
        language: 'EN',
        finish: 'holo',
      },
      {fetchImpl: fetchMock, allowEnglishRefFallback: true},
    );

    expect(res.quote?.source).toBe('tcgdex');
    expect(res.quote?.amount_raw).toBe(124.5);
    expect(res.quote?.is_en_ref).toBeUndefined();
  });

  it('4. falls back to English counterpart price (is_en_ref: true) for JP cards when allowEnglishRefFallback is enabled', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/v2/ja/')) {
        return new Response(JSON.stringify({id: 'sv4a-232'}), {
          status: 200,
          headers: {'Content-Type': 'application/json'},
        });
      }
      return new Response(
        JSON.stringify({
          pricing: {
            tcgplayer: {
              holofoil: {marketPrice: 88.25},
            },
          },
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }) as unknown as typeof fetch;

    const res = await resolveMarketPriceQuote(
      {
        game: 'Pokémon',
        setCode: 'PAF',
        cardNumber: '232/091',
        cardName: 'Charizard ex',
        language: 'JP',
        finish: 'holo',
      },
      {fetchImpl: fetchMock, allowEnglishRefFallback: true},
    );

    expect(res.quote?.source).toBe('tcgdex');
    expect(res.quote?.amount_raw).toBe(88.25);
    expect(res.quote?.is_en_ref).toBe(true);
  });

  it('5. generateSku uses card_number_numerator (MEW-050-A109, never 050165), PFL maps to Phantasmal Flames, and MGM is rejected', async () => {
    expect(
      generateSku({
        setCode: 'MEW',
        game: 'Pokémon',
        collectorNumber: '050/165',
        idSuffix: 'A109',
      }),
    ).toBe('MEW-050-A109');

    expect(resolvePokemonSetDisplayName('PFL')).toBe('Phantasmal Flames');
    expect(resolvePokemonTcgdexSetId('PFL')).toBe('me02');
    expect(resolvePokemonSetDisplayName('UNKNOWN_CODE')).toBeNull();
    expect(resolvePokemonSetDisplayName('UNKNOWN_CODE')).not.toBe('Standard');

    const mgmCheck = validateCatalogSanityCheck({
      game: 'Pokémon',
      setCode: 'MGM',
      collectorNumber: '003/132',
      language: 'EN',
      catalogMatch: null,
    });
    expect(mgmCheck.passed).toBe(false);
    expect(mgmCheck.sanitizedSetCode).toBeNull();

    const pflMatch = await verifyCardAgainstCatalog({
      game: 'Pokémon',
      setCode: 'PFL',
      collectorNumber: '013/094',
      cardName: 'Mega Charizard X ex',
      setName: 'Phantasmal Flames',
    });
    expect(pflMatch.matched).toBe(true);
    expect(pflMatch.record?.rarity).toBe('Double Rare');
  });
});

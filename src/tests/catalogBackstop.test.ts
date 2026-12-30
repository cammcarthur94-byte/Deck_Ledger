import {describe, expect, it} from 'vitest';
import {buildCatalogRows} from '@/src/lib/catalog/tcgcsvMapper';
import {postProcessGeminiScanResult} from '@/src/lib/gemini/server';
import {
  findCandidatePrintingsByName,
  findUniqueCatalogMatchByNameAndNumber,
} from '@/src/lib/scanning/catalogVerifier';

describe('card_catalog_cache authoritative backstop & finish constraints', () => {
  it('extracts set_code, release_year, deduplicated valid_finishes, and is_sealed without excluding unnumbered singles', () => {
    const group = {
      groupId: 23456,
      name: 'Scarlet & Violet: 151',
      abbreviation: 'mew',
      publishedOn: '2023-09-22T00:00:00Z',
      categoryId: 3,
    };

    const products = [
      {
        productId: 1001,
        name: 'Charizard ex',
        extendedData: [
          {name: 'Number', value: '199/165'},
          {name: 'Rarity', value: 'Special Illustration Rare'},
        ],
      },
      {
        productId: 1002,
        name: 'Mewtwo Promo Token',
        extendedData: [],
      },
      {
        productId: 1003,
        name: 'Scarlet & Violet 151 Booster Box',
        extendedData: [{name: 'UPC', value: '820650853159'}],
      },
    ];

    const prices = [
      {productId: 1001, subTypeName: 'Holofoil', marketPrice: 185.0},
      {productId: 1001, subTypeName: 'Holofoil', marketPrice: 185.0},
      {productId: 1002, subTypeName: 'Normal', marketPrice: 2.5},
      {productId: 1002, subTypeName: 'Holofoil', marketPrice: 6.0},
      {productId: 1003, subTypeName: 'Normal', marketPrice: 120.0},
    ];

    // Default includeSealed=false skips Booster Box, keeps unnumbered single Promo Token
    const result = buildCatalogRows('Pokémon', group, products, prices);
    expect(result.sealedSkipped).toBe(1);
    expect(result.cardsProcessed).toBe(2);

    const charizard = result.rows.find((r) => r.tcgplayer_product_id === 1001);
    expect(charizard?.set_code).toBe('MEW');
    expect(charizard?.release_year).toBe(2023);
    expect(charizard?.valid_finishes).toEqual(['Holofoil']);
    expect(charizard?.is_sealed).toBe(false);

    const tokenRows = result.rows.filter((r) => r.tcgplayer_product_id === 1002);
    expect(tokenRows).toHaveLength(2);
    expect(tokenRows[0].valid_finishes).toEqual(['Normal', 'Holofoil']);
    expect(tokenRows[0].is_sealed).toBe(false);

    // When includeSealed=true, sealed rows are explicitly flagged is_sealed=true
    const withSealed = buildCatalogRows('Pokémon', group, products, prices, {
      includeSealed: true,
    });
    const boosterBox = withSealed.rows.find((r) => r.tcgplayer_product_id === 1003);
    expect(boosterBox?.is_sealed).toBe(true);
  });

  it('excludes is_sealed = true rows from single-card catalog verification queries', async () => {
    const sealedFilters: unknown[] = [];
    const mockRows = [
      {
        game: 'Pokémon',
        set_code: 'SSP',
        set_name: 'Surging Sparks',
        collector_number: '238/191',
        card_name: 'Pikachu ex Booster Box',
        rarity: null,
        release_year: 2024,
        finish: 'normal',
        is_sealed: true,
        market_price_usd: 150.0,
        allowed_finishes: ['normal'],
        valid_finishes: ['Normal'],
      },
      {
        game: 'Pokémon',
        set_code: 'SSP',
        set_name: 'Surging Sparks',
        collector_number: '238/191',
        card_name: 'Pikachu ex',
        rarity: 'Special Illustration Rare',
        release_year: 2024,
        finish: 'holo',
        is_sealed: false,
        market_price_usd: 320.0,
        allowed_finishes: ['holo'],
        valid_finishes: ['Holofoil'],
      },
    ];

    const makeChain = () => {
      const chain: Record<string, unknown> = {
        eq: (col: string, val: unknown) => {
          if (col === 'is_sealed') sealedFilters.push(val);
          return chain;
        },
        ilike: () => chain,
        limit: () => chain,
        then: (resolve: (val: unknown) => void) => resolve({data: mockRows, error: null}),
      };
      return chain;
    };

    const fakeSupabase = {
      from: () => ({
        select: () => makeChain(),
      }),
    };

    const match = await findUniqueCatalogMatchByNameAndNumber({
      game: 'Pokémon',
      cardName: 'Pikachu ex',
      collectorNumber: '238/191',
      supabase: fakeSupabase as never,
    });
    expect(sealedFilters).toContain(false);
    expect(match?.cardName).toBe('Pikachu ex');
    expect(match?.validFinishes).toEqual(['Holofoil']);

    // Also verify findCandidatePrintingsByName skips is_sealed=true rows
    const candidates = await findCandidatePrintingsByName({
      game: 'Pokémon',
      cardName: 'Pikachu ex',
      supabase: fakeSupabase as never,
    });
    expect(candidates.every((c) => !c.cardName.includes('Booster Box'))).toBe(true);
  });

  it('backfills rarity, set_code, and release_year and auto-locks single-finish cards', () => {
    const processed = postProcessGeminiScanResult(
      {
        game: 'Pokémon',
        cardName: 'Charizard ex',
        setCode: null,
        setName: null,
        collectorNumber: '199/165',
        rarity: null,
        year: null,
        finish: 'normal', // Glare-confused normal guess
        language: 'EN',
        conditionEstimate: 'NM',
        imageQuality: 'good',
        confidence: 78,
      },
      null,
      {
        matched: true,
        source: 'supabase_cache',
        mismatchReason: null,
        priceStale: false,
        record: {
          game: 'Pokémon',
          setCode: 'MEW',
          setName: '151',
          collectorNumber: '199/165',
          cardName: 'Charizard ex',
          rarity: 'Special Illustration Rare',
          year: 2023,
          marketPrice: 185.0,
          allowedFinishes: ['holo'],
          validFinishes: ['Holofoil'],
        },
      },
    );

    expect(processed.rarity).toBe('Special Illustration Rare');
    expect(processed.setCode).toBe('MEW');
    expect(processed.setName).toBe('151');
    expect(processed.year).toBe(2023);
    expect(processed.finish).toBe('holo');
    expect(processed.autoLocked).toBe(true);
    expect(processed.needsFinishReview).toBe(false);
    expect(processed.validFinishes).toEqual(['Holofoil']);
  });

  it('rejects impossible finish guesses when valid_finishes has multiple options', () => {
    const processed = postProcessGeminiScanResult(
      {
        game: 'Magic: The Gathering',
        cardName: 'Lightning Bolt',
        setCode: 'M11',
        setName: 'Magic 2011',
        collectorNumber: '149',
        rarity: 'Common',
        year: 2010,
        finish: 'reverse_holo', // Impossible for MTG M11
        language: 'EN',
        conditionEstimate: 'NM',
        imageQuality: 'good',
        confidence: 92,
      },
      null,
      {
        matched: true,
        source: 'supabase_cache',
        mismatchReason: null,
        priceStale: false,
        record: {
          game: 'Magic: The Gathering',
          setCode: 'M11',
          setName: 'Magic 2011',
          collectorNumber: '149',
          cardName: 'Lightning Bolt',
          rarity: 'Common',
          year: 2010,
          marketPrice: 1.5,
          allowedFinishes: ['normal', 'holo'],
          validFinishes: ['Normal', 'Holofoil'],
        },
      },
    );

    expect(processed.finish).toBe('unknown');
    expect(processed.needsFinishReview).toBe(true);
    expect(processed.autoLocked).toBe(false);
    expect(processed.allowedFinishes).toEqual(['normal', 'holo']);
    expect(processed.validFinishes).toEqual(['Normal', 'Holofoil']);
  });
});

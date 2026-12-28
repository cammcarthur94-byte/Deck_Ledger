import {describe, expect, it} from 'vitest';
import {
  buildCatalogRows,
  DEFAULT_TCGCSV_CATEGORY_IDS,
  resolveCategoryGame,
  type TcgcsvGroup,
  type TcgcsvPrice,
  type TcgcsvProduct,
} from '@/src/lib/catalog/tcgcsvMapper';
import {extractCardNumberNumerator} from '@/src/lib/scanning/catalogVerifier';
import {resolveCardLanguageWithGameHints} from '@/src/lib/scanning/language';
import {resolvePrintingCandidates} from '@/src/lib/scanning/resolvePrintingCandidates';
import {
  detectUnionArenaLanguageFromPrefix,
  findUnionArenaSet,
  normalizeUnionArenaRarity,
  parseUnionArenaCardCode,
} from '@/src/lib/scanning/unionarenaReferences';

describe('Union Arena Support', () => {
  it('parses [SET]/[SERIES]-[VOL]-[NUMBER] preserving /, -, and leading zeros', () => {
    const parsed = parseUnionArenaCardCode('UE01BT/BLC-1-041');
    expect(parsed).toEqual({
      canonicalCode: 'UE01BT/BLC-1-041',
      setCode: 'UE01BT',
      baseSetCode: 'UE01',
      seriesCode: 'BLC',
      volume: '1',
      cardNumber: '041',
      language: 'EN',
    });

    expect(extractCardNumberNumerator('UE01BT/BLC-1-041')).toBe('UE01BT/BLC-1-041');

    const setInfo = findUnionArenaSet('UE01BT/BLC-1-041');
    expect(setInfo?.set_name).toBe('BLEACH: Thousand-Year Blood War');
    expect(setInfo?.language).toBe('EN');
  });

  it('auto-detects EN vs JP from Union Arena set prefix and supports series fallback', () => {
    expect(detectUnionArenaLanguageFromPrefix('UE01BT')).toBe('EN');
    expect(detectUnionArenaLanguageFromPrefix('UEX01BT')).toBe('EN');
    expect(detectUnionArenaLanguageFromPrefix('UP01BT')).toBe('EN');
    expect(detectUnionArenaLanguageFromPrefix('UA08BT')).toBe('JP');
    expect(detectUnionArenaLanguageFromPrefix('EX07BT')).toBe('JP');
    expect(detectUnionArenaLanguageFromPrefix('PC01')).toBe('JP');

    expect(
      resolveCardLanguageWithGameHints({
        game: 'Union Arena',
        language: 'UNKNOWN',
        setCode: 'UA08BT',
      }),
    ).toBe('JP');

    // Series fallback when set prefix is missing or misread
    const fallback = findUnionArenaSet('BLC', 'EN');
    expect(fallback?.set_code).toBe('UE01BT');
    expect(fallback?.set_name).toBe('BLEACH: Thousand-Year Blood War');
  });

  it('normalizes canonical Union Arena rarities and extracts parallel_stars separately', () => {
    expect(normalizeUnionArenaRarity('Common')).toEqual({
      baseRarity: 'C',
      parallelStars: 0,
      canonicalRarity: 'C',
    });
    expect(normalizeUnionArenaRarity('Uncommon')).toEqual({
      baseRarity: 'U',
      parallelStars: 0,
      canonicalRarity: 'U',
    });
    expect(normalizeUnionArenaRarity('UR')).toEqual({
      baseRarity: 'UR',
      parallelStars: 0,
      canonicalRarity: 'UR',
    });
    expect(normalizeUnionArenaRarity('SP')).toEqual({
      baseRarity: 'SP',
      parallelStars: 0,
      canonicalRarity: 'SP',
    });
    expect(normalizeUnionArenaRarity('Action Point')).toEqual({
      baseRarity: 'AP',
      parallelStars: 0,
      canonicalRarity: 'AP',
    });
    expect(normalizeUnionArenaRarity('PcSR')).toEqual({
      baseRarity: 'PcSR',
      parallelStars: 0,
      canonicalRarity: 'PcSR',
    });
    expect(normalizeUnionArenaRarity('SR*')).toEqual({
      baseRarity: 'SR',
      parallelStars: 1,
      canonicalRarity: 'SR*',
    });
    expect(normalizeUnionArenaRarity('SR**')).toEqual({
      baseRarity: 'SR',
      parallelStars: 2,
      canonicalRarity: 'SR**',
    });
    expect(normalizeUnionArenaRarity('Super Rare', 'Ichigo Kurosaki (SR***)')).toEqual({
      baseRarity: 'SR',
      parallelStars: 3,
      canonicalRarity: 'SR***',
    });
  });

  it('keeps SR, SR*, SR**, and SR*** separate in resolvePrintingCandidates and prompts Confirm printing when stars are uncertain', () => {
    const candidates = [
      {
        catalogId: 'ua-base',
        cardName: 'Ichigo Kurosaki',
        setCode: 'UE01BT',
        setName: 'BLEACH: Thousand-Year Blood War',
        collectorNumber: 'UE01BT/BLC-1-041',
        rarity: 'SR',
        parallel_stars: 0 as const,
        marketPrice: 4.5,
      },
      {
        catalogId: 'ua-1star',
        cardName: 'Ichigo Kurosaki',
        setCode: 'UE01BT',
        setName: 'BLEACH: Thousand-Year Blood War',
        collectorNumber: 'UE01BT/BLC-1-041',
        rarity: 'SR*',
        parallel_stars: 1 as const,
        marketPrice: 38.0,
      },
      {
        catalogId: 'ua-2star',
        cardName: 'Ichigo Kurosaki',
        setCode: 'UE01BT',
        setName: 'BLEACH: Thousand-Year Blood War',
        collectorNumber: 'UE01BT/BLC-1-041',
        rarity: 'SR**',
        parallel_stars: 2 as const,
        marketPrice: 145.0,
      },
      {
        catalogId: 'ua-3star',
        cardName: 'Ichigo Kurosaki',
        setCode: 'UE01BT',
        setName: 'BLEACH: Thousand-Year Blood War',
        collectorNumber: 'UE01BT/BLC-1-041',
        rarity: 'SR***',
        parallel_stars: 3 as const,
        marketPrice: 490.0,
      },
    ];

    // Uncertain star count on Pass 1 -> must NOT auto-confirm, must prompt Confirm printing
    const uncertain = resolvePrintingCandidates({
      game: 'Union Arena',
      candidates,
      cardName: 'Ichigo Kurosaki',
      setCode: 'UE01BT',
      collectorNumber: 'UE01BT/BLC-1-041',
      parallelStars: null,
    });
    expect(uncertain.autoConfirmed).toBeNull();
    expect(uncertain.diagnosticReason).toBe('uncertain_parallel_stars');
    expect(uncertain.candidates).toHaveLength(4);

    // Explicit 2-star -> auto-confirms exact SR** printing
    const twoStar = resolvePrintingCandidates({
      game: 'Union Arena',
      candidates,
      cardName: 'Ichigo Kurosaki',
      setCode: 'UE01BT',
      collectorNumber: 'UE01BT/BLC-1-041',
      parallelStars: 2,
    });
    expect(twoStar.autoConfirmed?.catalogId).toBe('ua-2star');
    expect(twoStar.autoConfirmed?.marketPrice).toBe(145.0);
  });

  it('wires TCGCSV Category 81 into DEFAULT_TCGCSV_CATEGORY_IDS and preserves star-parallel rarities', () => {
    expect(DEFAULT_TCGCSV_CATEGORY_IDS).toContain(81);
    expect(resolveCategoryGame({categoryId: 81, name: 'Union Arena'})).toBe(
      'Union Arena',
    );

    const group: TcgcsvGroup = {
      groupId: 8101,
      name: 'BLEACH: Thousand-Year Blood War',
      abbreviation: 'UE01BT',
      publishedOn: '2024-10-04T00:00:00',
      categoryId: 81,
    };
    const products: TcgcsvProduct[] = [
      {
        productId: 810001,
        name: 'Ichigo Kurosaki',
        categoryId: 81,
        groupId: 8101,
        extendedData: [
          {name: 'Number', value: 'UE01BT/BLC-1-041'},
          {name: 'Rarity', value: 'SR'},
        ],
      },
      {
        productId: 810002,
        name: 'Ichigo Kurosaki (SR**)',
        categoryId: 81,
        groupId: 8101,
        extendedData: [
          {name: 'Number', value: 'UE01BT/BLC-1-041'},
          {name: 'Rarity', value: 'SR**'},
        ],
      },
    ];
    const prices: TcgcsvPrice[] = [
      {productId: 810001, subTypeName: 'Foil', marketPrice: 4.5},
      {productId: 810002, subTypeName: 'Foil', marketPrice: 145.0},
    ];

    const res = buildCatalogRows('Union Arena', group, products, prices, {
      categoryId: 81,
    });
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]?.rarity).toBe('SR');
    expect(res.rows[0]?.market_price_usd).toBe(4.5);
    expect(res.rows[1]?.rarity).toBe('SR**');
    expect(res.rows[1]?.market_price_usd).toBe(145.0);
  });
});

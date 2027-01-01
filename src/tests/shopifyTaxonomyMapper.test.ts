import {describe, expect, it} from 'vitest';
import {
  buildDeterministicHandle,
  mapDeckLedgerCardToShopifyAttributes,
  mapShopifyCondition,
  mapShopifyFinish,
  mapShopifyGrading,
  mapShopifyRarity,
  resolveShopifyCategoryKind,
  selectShopifyTradingCardCategory,
} from '@/src/lib/marketplaces/shopifyTaxonomyMapper';

describe('shopifyTaxonomyMapper', () => {
  it('maps DeckLedger conditions to Shopify category attribute labels and handles', () => {
    expect(mapShopifyCondition('NM')).toBe('Near Mint');
    expect(mapShopifyCondition('LP')).toBe('Lightly Played');
    expect(mapShopifyCondition('MP')).toBe('Moderately Played');
    expect(mapShopifyCondition('HP')).toBe('Heavily Played');
    expect(mapShopifyCondition('DMG')).toBe('Damaged');
    expect(mapShopifyCondition('Mint')).toBe('Mint');
    expect(mapShopifyCondition('Graded')).toBe('Graded');
    expect(buildDeterministicHandle('condition Near Mint')).toBe('condition-near-mint');
  });

  it('maps finishes, grades, and rarities to normalized values and handles', () => {
    expect(mapShopifyFinish('normal')).toBe('Non-Foil');
    expect(mapShopifyFinish('reverse_holo')).toBe('Reverse Holo');
    expect(mapShopifyFinish('Etched Holo')).toBe('Etched');
    expect(mapShopifyGrading({gradingCompany: null, gradeValue: null})).toBe('Raw');
    expect(mapShopifyGrading({gradingCompany: 'PSA', gradeValue: '10'})).toBe('PSA 10');
    expect(buildDeterministicHandle('grading PSA 10')).toBe('grading-psa-10');
    expect(mapShopifyRarity('SIR')).toBe('Special Illustration Rare');
    expect(mapShopifyRarity('Illustration Rare')).toBe('Illustration Rare');
    expect(mapShopifyRarity('holo_rare')).toBe('Holo Rare');
    expect(buildDeterministicHandle('rarity Illustration Rare')).toBe('rarity-illustration-rare');
  });

  it('maps a full card to deterministic category attribute entries', () => {
    const attrs = mapDeckLedgerCardToShopifyAttributes({
      game: 'Pokemon',
      condition: 'NM',
      finish: 'holo',
      rarity: 'Illustration Rare',
      gradingCompany: null,
      gradeValue: null,
    });
    expect(attrs.map((a) => a.key)).toEqual([
      'condition',
      'finish',
      'grading',
      'rarity',
      'game',
    ]);
    expect(attrs[0]).toMatchObject({
      attributeName: 'Condition',
      value: 'Near Mint',
      handle: 'condition-near-mint',
      metaobjectType: 'shopify--condition',
    });
    expect(attrs[2]).toMatchObject({value: 'Raw', handle: 'grading-raw'});
  });

  it('selects sports vs TCG Trading Cards category from Shopify taxonomy results', () => {
    expect(resolveShopifyCategoryKind('NHL')).toBe('sports');
    expect(resolveShopifyCategoryKind('Pokemon')).toBe('tcg');
    const categories = [
      {
        id: 'gid://shopify/TaxonomyCategory/tcg',
        name: 'Collectible Trading Cards',
        fullName:
          'Arts & Entertainment > Hobbies & Creative Arts > Collectibles > Collectible Trading Cards',
        level: 3,
        isLeaf: true,
      },
      {
        id: 'gid://shopify/TaxonomyCategory/sports',
        name: 'Sports Trading Cards',
        fullName:
          'Arts & Entertainment > Hobbies & Creative Arts > Collectibles > Sports Trading Cards',
        level: 3,
        isLeaf: true,
      },
    ];
    expect(selectShopifyTradingCardCategory(categories, 'Pokemon')?.id).toBe(
      'gid://shopify/TaxonomyCategory/tcg',
    );
    expect(selectShopifyTradingCardCategory(categories, 'NBA')?.id).toBe(
      'gid://shopify/TaxonomyCategory/sports',
    );
  });
});

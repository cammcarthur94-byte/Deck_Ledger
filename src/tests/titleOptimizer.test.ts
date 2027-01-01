import {describe, expect, it} from 'vitest';
import {optimizeListingTitle} from '@/src/lib/marketplaces/titleOptimizer';

describe('optimizeListingTitle', () => {
  it('builds a priority-ordered title within 80 characters', () => {
    const result = optimizeListingTitle({
      cardName: 'Mega Dragonite ex',
      cardNumber: '091',
      setName: 'Obsidian Flames',
      setCode: 'OBF',
      finish: 'holo',
      condition: 'NM',
      game: 'Pokémon',
    });

    expect(result.title).toBe(
      'Mega Dragonite ex #091 Obsidian Flames Holo NM Pokemon',
    );
    expect(result.title.length).toBeLessThanOrEqual(80);
    expect(result.wasTruncated).toBe(false);
  });

  it('preserves card name, number, grade, and condition for graded cards', () => {
    const result = optimizeListingTitle({
      cardName: 'Charizard ex',
      cardNumber: '199/165',
      setName: 'Scarlet & Violet 151',
      setCode: 'MEW',
      gradingCompany: 'PSA',
      gradeValue: '10',
      finish: 'holo',
      condition: 'NM',
      game: 'Pokemon',
    });

    expect(result.title).toContain('Charizard ex #199/165');
    expect(result.title).toContain('PSA 10');
    expect(result.title).toContain('NM');
    expect(result.title.length).toBeLessThanOrEqual(80);
  });

  it('never cuts a word in the middle when trimming', () => {
    const result = optimizeListingTitle({
      cardName:
        'Supercalifragilistic Ultra Premium Collector Edition Dragonite ex',
      cardNumber: '091/100',
      setName: 'Scarlet and Violet Mega Evolution Special Illustration Collection',
      setCode: 'MEG',
      finish: 'reverse holo',
      grade: 'PSA 10',
      condition: 'NM',
      game: 'Pokemon',
      rarity: 'Special Illustration Rare',
      year: 2026,
    });

    expect(result.title.length).toBeLessThanOrEqual(80);
    const allWords = result.title.split(' ');
    expect(allWords).toContain('#091/100');
    for (const word of allWords) {
      expect(word.length).toBeGreaterThan(0);
    }
    expect(result.title).not.toMatch(/\S{81,}/);
  });

  it('deduplicates repeated words and omits normal finish', () => {
    const result = optimizeListingTitle({
      cardName: 'Holo Charizard Holo',
      cardNumber: '4/102',
      setName: 'Holo Base Set',
      finish: 'Holo',
      condition: 'LP',
      game: 'Pokemon',
    });

    expect(result.title.toLowerCase().match(/\bholo\b/g)).toHaveLength(1);
    const normal = optimizeListingTitle({
      cardName: 'Pikachu',
      cardNumber: '58/102',
      finish: 'non-foil',
      condition: 'NM',
      game: 'Pokemon',
    });
    expect(normal.title.toLowerCase()).not.toContain('non-foil');
    expect(normal.title.toLowerCase()).not.toContain('normal');
  });

  it('uses the official set code when the full set name overflows', () => {
    const result = optimizeListingTitle(
      {
        cardName: 'Umbreon ex',
        cardNumber: '161/131',
        setName: 'Scarlet & Violet Prismatic Evolutions Extra Long Name',
        setCode: 'PRE',
        condition: 'NM',
        game: 'Pokemon',
      },
      {maxLength: 45},
    );

    expect(result.title.length).toBeLessThanOrEqual(45);
    expect(result.title).toContain('#161/131');
    expect(result.title).toContain('PRE');
    expect(result.title).not.toContain('Prismatic');
    expect(result.wasTruncated).toBe(true);
  });

  it('handles very long card and set names cleanly with dangling punctuation removed', () => {
    const result = optimizeListingTitle({
      cardName: 'An Extremely Long Card Name That Keeps Going And Going Without Stopping Forever -',
      cardNumber: '123/456',
      setName: 'A Very Long Set Name That Cannot Possibly Fit Inside An eBay Listing Title |',
      finish: 'etched',
      condition: 'MP',
      game: 'One Piece',
      rarity: 'Secret Rare',
      year: 2026,
    });

    expect(result.title.length).toBeLessThanOrEqual(80);
    expect(result.title).not.toMatch(/\s{2,}/);
    expect(result.title).not.toMatch(/[-—|/,:;]$/);
    expect(result.title).toContain('#123/456');
    // No truncated half-word from the end of a dropped token
    expect(result.title).not.toMatch(/\b(?:Stoppin|Posi|Possibl)\b/i);
  });

  it('stays within 80 chars for a single oversized word without cutting it', () => {
    const result = optimizeListingTitle({
      cardName: 'Supercalifragilisticexpialidocious'.repeat(3),
      cardNumber: '001',
      setName: 'Set',
      condition: 'NM',
      game: 'Pokemon',
    });
    expect(result.title.length).toBeLessThanOrEqual(80);
    expect(result.title).not.toMatch(/Supercalifragilistic/i);
    expect(result.title.length).toBeGreaterThan(0);
  });

  it('uses a whole-word fallback instead of mid-word slicing for tiny limits', () => {
    const result = optimizeListingTitle(
      {cardName: 'Supercalifragilistic', cardNumber: '', setName: ''},
      {maxLength: 4},
    );
    expect(result.title.length).toBeLessThanOrEqual(4);
    expect(result.title).toBe('Card');
  });

  it('skips an oversized card-name word and keeps later shorter words', () => {
    const result = optimizeListingTitle(
      {
        cardName: 'Supercalifragilisticexpialidocious Dragonite',
        cardNumber: '091',
        setName: 'Set',
      },
      {maxLength: 30},
    );
    expect(result.title.length).toBeLessThanOrEqual(30);
    expect(result.title).toContain('Dragonite');
    expect(result.title).not.toMatch(/Supercalifragilistic/i);
  });

  it('respects a configurable maximum length', () => {
    const result = optimizeListingTitle(
      {
        cardName: 'Dark Magician',
        cardNumber: 'SDY-006',
        setName: 'Starter Deck: Yugi',
        finish: 'holo',
        condition: 'NM',
        game: 'Yu-Gi-Oh!',
      },
      {maxLength: 30},
    );

    expect(result.title.length).toBeLessThanOrEqual(30);
    expect(result.title).toContain('Dark Magician');
    expect(result.title.split(' ').every((word) => word.length > 0)).toBe(true);
  });
});

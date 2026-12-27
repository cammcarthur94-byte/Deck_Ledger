import {describe, expect, it} from 'vitest';
import {postProcessGeminiScanResult} from '@/src/lib/gemini/server';
import {
  cardNamesFuzzyMatch,
  evaluateCatalogCrossCheck,
  verifyCardAgainstCatalog,
} from '@/src/lib/scanning/catalogVerifier';

describe('Gemini Vision Literal-First & Strict Catalog Cross-Verification', () => {
  it('preserves literal null on obscured set codes and collector numbers in postProcessGeminiScanResult', () => {
    const result = postProcessGeminiScanResult({
      game: 'Pokémon',
      cardName: 'Charizard ex',
      setName: 'Scarlet & Violet — 151',
      printed_set_code: null,
      printed_card_number: null,
      printed_copyright_year: '2023',
      setCode: 'MEW',
      collectorNumber: '199/165',
      rarity: 'Special Illustration Rare',
      year: 2023,
      finish: 'holo',
      language: 'EN',
      languageConfidence: 95,
      conditionEstimate: 'NM',
      imageQuality: 'glare',
      confidence: 0.78,
      diagnosticReason: 'Glare obscured set code and collector number.',
    });

    expect(result.printedSetCode).toBeNull();
    expect(result.printedCardNumber).toBeNull();
    expect(result.setCode).toBeNull();
    expect(result.collectorNumber).toBeNull();
    expect(result.printedCopyrightYear).toBe('2023');
  });

  it('flags set_number_name_mismatch when set_code + collector_number resolves to a different card name', async () => {
    expect(cardNamesFuzzyMatch('Pikachu', 'Charizard ex')).toBe(false);
    expect(cardNamesFuzzyMatch('Charizard ex', 'Charizard ex')).toBe(true);

    const verification = await verifyCardAgainstCatalog({
      game: 'Pokémon',
      setCode: 'MEW',
      collectorNumber: '199/165',
      cardName: 'Pikachu',
      setName: 'Scarlet & Violet — 151',
      rarity: 'Special Illustration Rare',
    });

    expect(verification.matched).toBe(false);
    expect(verification.mismatchReason).toBe('set_number_name_mismatch');
    expect(verification.record?.cardName).toBe('Charizard ex');

    const crossCheck = evaluateCatalogCrossCheck({
      cardName: 'Pikachu',
      setCode: 'MEW',
      collectorNumber: '199/165',
      confidence: 0.92,
      needsFinishReview: false,
      hasMarketQuote: false,
      catalogVerification: verification,
      candidatePrintings: [
        {
          cardName: 'Pikachu',
          setCode: 'SVI',
          setName: 'Scarlet & Violet Base',
          collectorNumber: '025/198',
          rarity: 'Common',
          finish: 'normal',
          marketPrice: 0.45,
          source: 'local_catalog',
        },
      ],
    });

    expect(crossCheck.status).toBe('needs_review');
    expect(crossCheck.diagnosticReason).toBe('set_number_name_mismatch');
    expect(crossCheck.candidatePrintings.length).toBeGreaterThanOrEqual(2);
    expect(crossCheck.candidatePrintings[0].setCode).toBe('MEW');
  });

  it('flags ambiguous_reprint when set_code is null and multiple reprints match', async () => {
    const verification = await verifyCardAgainstCatalog({
      game: 'Pokémon',
      setCode: null,
      collectorNumber: null,
      cardName: 'Charizard ex',
    });

    const crossCheck = evaluateCatalogCrossCheck({
      cardName: 'Charizard ex',
      setCode: null,
      collectorNumber: null,
      confidence: 0.85,
      needsFinishReview: false,
      hasMarketQuote: false,
      catalogVerification: verification,
      candidatePrintings: [
        {
          cardName: 'Charizard ex',
          setCode: 'MEW',
          setName: 'Scarlet & Violet — 151',
          collectorNumber: '199/165',
          rarity: 'Special Illustration Rare',
          finish: 'holo',
          marketPrice: 148.5,
          source: 'tcgcsv',
        },
        {
          cardName: 'Charizard ex',
          setCode: 'OBF',
          setName: 'Obsidian Flames',
          collectorNumber: '125/197',
          rarity: 'Double Rare',
          finish: 'holo',
          marketPrice: 8.5,
          source: 'tcgcsv',
        },
      ],
    });

    expect(crossCheck.status).toBe('needs_review');
    expect(crossCheck.diagnosticReason).toBe('ambiguous_reprint');
    expect(crossCheck.candidatePrintings).toHaveLength(2);
  });

  it('flags unreadable_set_code when set_code is null and no multiple reprints exist', async () => {
    const verification = await verifyCardAgainstCatalog({
      game: 'Pokémon',
      setCode: null,
      collectorNumber: '199/165',
      cardName: 'Charizard ex',
    });

    const crossCheck = evaluateCatalogCrossCheck({
      cardName: 'Charizard ex',
      setCode: null,
      collectorNumber: '199/165',
      confidence: 0.85,
      needsFinishReview: false,
      hasMarketQuote: false,
      catalogVerification: verification,
      candidatePrintings: [],
    });

    expect(crossCheck.status).toBe('needs_review');
    expect(crossCheck.diagnosticReason).toBe('unreadable_set_code');
  });
});

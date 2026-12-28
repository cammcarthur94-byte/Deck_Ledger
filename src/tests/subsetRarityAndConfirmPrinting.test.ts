import {describe, expect, it} from 'vitest';
import {
  decodeCardIdentifiers,
  sanitizeRarityValue,
} from '@/src/lib/scanning/decode-card-identifiers';
import {
  evaluateCatalogCrossCheck,
  inferAlphaSubsetTargets,
  verifyCardAgainstCatalog,
} from '@/src/lib/scanning/catalogVerifier';
import {resolveCatalogAndVisualVerification} from '@/src/lib/gemini/server';
import type {GeminiCardScanResult} from '@/src/lib/scanning/classification';

function makeScanResult(overrides: Partial<GeminiCardScanResult> = {}): GeminiCardScanResult {
  return {
    game: 'Pokémon',
    cardName: 'Wartortle',
    setName: 'Pokémon GO',
    setCode: 'PGO',
    collectorNumber: '016/078',
    cardNumberNumerator: '016',
    cardNumberDenominator: '078',
    rarity: 'Uncommon',
    finish: 'normal',
    allowedFinishes: ['normal', 'reverse_holo'],
    autoLocked: false,
    needsFinishReview: false,
    language: 'EN',
    languageConfidence: 99,
    year: 2022,
    conditionEstimate: 'Near Mint',
    imageQuality: 'good',
    confidence: 0.92,
    diagnosticReason: '',
    identifiersRead: {
      setSymbolDescription: 'PGO',
      setCodeLocation: 'bottom-left',
      rarityIndicatorDescription: 'black diamond',
      copyrightLine: '2022 Pokémon',
      foilCueDescription: 'matte',
    },
    ...overrides,
  };
}

describe('subset resolution, rarity sanitization, and confirm printing tightening', () => {
  it('rejects raw symbol colors like "white" and "silver" from displayed rarity', () => {
    expect(sanitizeRarityValue('white')).toBeNull();
    expect(sanitizeRarityValue('black')).toBeNull();
    expect(sanitizeRarityValue('silver')).toBeNull();
    expect(sanitizeRarityValue('gold')).toBeNull();
    expect(sanitizeRarityValue('white star')).toBeNull();
    expect(sanitizeRarityValue('Illustration Rare')).toBe('Illustration Rare');

    const decoded = decodeCardIdentifiers({
      game: 'Pokémon',
      rawRarity: 'white',
      rarityIndicatorDescription: 'white',
      rawCollectorNumber: 'GG30/GG70',
      rawFinish: 'holo',
    });
    expect(decoded.canonicalRarity).toBeNull();
    expect(decoded.collectorNumber).toBe('GG30/GG70');
    expect(decoded.cardNumberNumerator).toBe('GG30');
  });

  it('resolves GG30 to Crown Zenith: Galarian Gallery and RC29 to Generations: Radiant Collection', async () => {
    const ggTargets = inferAlphaSubsetTargets('GG30/GG70');
    expect(ggTargets[0]?.tcgdexSetId).toBe('swsh12.5');
    expect(ggTargets[0]?.subsetLabel).toBe('Crown Zenith: Galarian Gallery');

    const rcTargets = inferAlphaSubsetTargets('RC29');
    expect(rcTargets[0]?.tcgdexSetId).toBe('g1');
    expect(rcTargets[0]?.subsetLabel).toBe('Generations: Radiant Collection');

    const ggMatch = await verifyCardAgainstCatalog({
      game: 'Pokémon',
      setCode: 'CRZ',
      collectorNumber: 'GG30',
      cardName: 'Pikachu',
    });
    expect(ggMatch.matched).toBe(true);
    expect(ggMatch.record?.setName).toBe('Crown Zenith: Galarian Gallery');
    expect(ggMatch.record?.collectorNumber).toBe('GG30/GG70');
    expect(ggMatch.record?.rarity).toBe('Illustration Rare');

    const rcMatch = await verifyCardAgainstCatalog({
      game: 'Pokémon',
      setCode: 'GEN',
      collectorNumber: 'RC29',
      cardName: 'Pikachu',
    });
    expect(rcMatch.matched).toBe(true);
    expect(rcMatch.record?.setName).toBe('Generations: Radiant Collection');
    expect(rcMatch.record?.collectorNumber).toBe('RC29/RC32');
    expect(rcMatch.record?.rarity).toBe('Ultra Rare');
  });

  it('does NOT trigger Confirm printing for unique Wartortle Pokémon GO 016/078 match', async () => {
    const verification = await resolveCatalogAndVisualVerification({
      result: makeScanResult(),
      crops: [],
      route: 'test/wartortle',
    });

    expect(verification.catalogVerification.matched).toBe(true);
    expect(verification.result.verificationMethod).toBe('exact_match');
    expect(verification.result.candidatePrintings ?? []).toHaveLength(0);

    const crossCheck = evaluateCatalogCrossCheck({
      cardName: verification.result.cardName,
      setCode: verification.result.setCode,
      collectorNumber: verification.result.collectorNumber,
      confidence: verification.result.confidence,
      needsFinishReview: false,
      hasMarketQuote: true,
      catalogVerification: verification.catalogVerification,
      candidatePrintings: verification.candidatePrintings,
    });

    expect(crossCheck.status).toBe('matched');
    expect(crossCheck.candidatePrintings).toHaveLength(0);
  });
});

import {describe, expect, it, vi} from 'vitest';
import {
  generateNumericOcrVariants,
  parseCollectorNumber,
  validateCatalogSanityCheck,
  verifyCardAgainstCatalog,
} from '@/src/lib/scanning/catalogVerifier';
import {resolveFinishLock} from '@/src/lib/scanning/foil-detection';
import {
  resolveCatalogAndVisualVerification,
  runSideBySideVisualChoicePass2,
} from '@/src/lib/gemini/server';
import {resolveMarketPriceQuote} from '@/src/lib/pricing/router';
import type {CandidatePrinting, GeminiCardScanResult} from '@/src/lib/scanning/classification';

describe('Hard Catalog Sanity Checks & Side-by-Side Pass 2 Verification', () => {
  it('1. parses collector numbers into numerator and denominator without stripping slash into 232091, and generates OCR swap variants', () => {
    const parsed = parseCollectorNumber('232/091');
    expect(parsed).toEqual({
      collector_number: '232/091',
      card_number_numerator: '232',
      card_number_denominator: '091',
    });

    const single = parseCollectorNumber('#107');
    expect(single).toEqual({
      collector_number: '107',
      card_number_numerator: '107',
      card_number_denominator: null,
    });

    const variants = generateNumericOcrVariants('O54');
    expect(variants).toContain('054');
  });

  it('2. rejects out-of-bounds set guesses (SV6A + #173), placeholder set codes (POK), and unverified JP guesses', () => {
    const sv6aCheck = validateCatalogSanityCheck({
      game: 'Pokémon',
      setCode: 'SV6A',
      collectorNumber: '173/064',
      language: 'JP',
      hasNonLatinTextHint: false,
      catalogMatch: null,
    });
    expect(sv6aCheck.passed).toBe(false);
    expect(sv6aCheck.reason).toBe('out_of_bounds_set_number');
    expect(sv6aCheck.sanitizedSetCode).toBeNull();
    expect(sv6aCheck.sanitizedLanguage).toBe('EN');

    const placeholderCheck = validateCatalogSanityCheck({
      game: 'Pokémon',
      setCode: 'POK',
      collectorNumber: '025',
      language: 'EN',
      catalogMatch: null,
    });
    expect(placeholderCheck.passed).toBe(false);
    expect(placeholderCheck.reason).toBe('placeholder_set_code');
    expect(placeholderCheck.sanitizedSetCode).toBeNull();
  });

  it('3. enforces rarity-to-finish constraints (SIR cannot be Normal Non-Foil)', () => {
    const lock = resolveFinishLock({
      game: 'Pokémon',
      rarity: 'Special Illustration Rare',
      cardName: 'Charizard ex',
      rawFinish: 'normal',
      imageQuality: 'good',
    });
    expect(lock.finish).toBe('holo');
    expect(lock.allowedFinishes).not.toContain('normal');
    expect(lock.needsFinishReview).toBe(false);
  });

  it('4. canonical overwrite locks official catalog fields and triggers valid price lookup', async () => {
    const verification = await verifyCardAgainstCatalog(
      {
        game: 'Pokémon',
        setCode: 'PAF',
        collectorNumber: '232/091',
        cardName: 'Charizard ex',
        setName: 'Paldean Fates',
        rarity: 'Special Illustration Rare',
        language: 'EN',
      },
      {
        customLookup: async () => ({
          catalogId: 'sv04.5-232',
          game: 'Pokémon',
          setCode: 'PAF',
          setName: 'Paldean Fates',
          collectorNumber: '232/091',
          cardName: 'Charizard ex',
          rarity: 'Special Illustration Rare',
          year: 2024,
          language: 'EN',
          imageUrl: 'https://assets.tcgdex.net/en/sv/sv04.5/232/low.webp',
          marketPrice: null,
          allowedFinishes: ['holo', 'etched'],
          metadataUpdatedAt: new Date().toISOString(),
          priceUpdatedAt: new Date().toISOString(),
        }),
      },
    );

    expect(verification.matched).toBe(true);
    expect(verification.record?.catalogId).toBe('sv04.5-232');
    expect(verification.record?.allowedFinishes).toEqual(['holo', 'etched']);

    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('sv04.5-232');
      return new Response(
        JSON.stringify({pricing: {tcgplayer: {holofoil: {marketPrice: 118.0}}}}),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }) as unknown as typeof fetch;

    const priceRes = await resolveMarketPriceQuote(
      {
        game: verification.record!.game,
        setCode: verification.record!.setCode,
        cardNumber: verification.record!.collectorNumber,
        cardName: verification.record!.cardName,
        language: verification.record!.language,
        finish: 'holo',
      },
      {fetchImpl: fetchMock},
    );
    expect(priceRes.quote?.amount_raw).toBe(118.0);
  });

  it('5. Pass 2 side-by-side returns a valid candidate index (>= 0.80) vs none fallback with suggested_matches', async () => {
    const candidates: CandidatePrinting[] = [
      {
        catalogId: 'sv03.5-151',
        cardName: 'Mew ex',
        setCode: 'MEW',
        setName: '151',
        collectorNumber: '151/165',
        rarity: 'Double Rare',
        finish: 'holo',
        language: 'EN',
        year: 2023,
        imageUrl: null,
        marketPrice: 14.5,
        source: 'local_catalog',
      },
      {
        catalogId: 'sv04.5-053',
        cardName: 'Mew ex',
        setCode: 'PAF',
        setName: 'Paldean Fates',
        collectorNumber: '053/091',
        rarity: 'Double Rare',
        finish: 'holo',
        language: 'EN',
        year: 2024,
        imageUrl: null,
        marketPrice: 12.0,
        source: 'local_catalog',
      },
    ];

    const crop = {
      region: 'full' as const,
      mimeType: 'image/webp' as const,
      base64Data: 'AAAA',
      width: 100,
      height: 140,
      byteLength: 4,
    };

    const hit = await runSideBySideVisualChoicePass2({
      scanCrops: [crop],
      candidates,
      game: 'Pokémon',
      cardName: 'Mew ex',
      invoker: async () => ({
        rawJson: {
          selectedCandidateIndex: 2,
          confidence: 0.94,
          reason: 'PAF 053/091 code and set symbol match.',
        },
      }),
    });
    expect(hit.selectedCandidate?.setCode).toBe('PAF');
    expect(hit.selectedIndex).toBe(2);

    const miss = await runSideBySideVisualChoicePass2({
      scanCrops: [crop],
      candidates,
      game: 'Pokémon',
      cardName: 'Mew ex',
      invoker: async () => ({
        rawJson: {
          selectedCandidateIndex: null,
          confidence: 0.42,
          reason: 'Collector block too blurry to distinguish.',
        },
      }),
    });
    expect(miss.selectedCandidate).toBeNull();

    const basePass1: GeminiCardScanResult = {
      game: 'Pokémon',
      cardName: 'Charizard ex',
      setName: null,
      setCode: 'POK',
      collectorNumber: '199/165',
      rarity: 'Special Illustration Rare',
      finish: 'holo',
      allowedFinishes: ['holo'],
      autoLocked: true,
      needsFinishReview: false,
      language: 'EN',
      year: 2023,
      conditionEstimate: 'NM',
      imageQuality: 'good',
      confidence: 0.72,
      identifiersRead: {
        setSymbolDescription: null,
        setCodeLocation: null,
        rarityIndicatorDescription: null,
        copyrightLine: null,
        foilCueDescription: null,
      },
      diagnosticReason: '',
    };

    const fallbackResult = await resolveCatalogAndVisualVerification({
      result: basePass1,
      crops: [crop],
      route: 'test',
      visualChoiceInvoker: async () => ({
        rawJson: {
          selectedCandidateIndex: null,
          confidence: 0.5,
          reason: 'Uncertain match.',
        },
      }),
    });
    expect(fallbackResult.result.catalogVerified).toBe(false);
    expect(fallbackResult.result.verificationMethod).toBe('needs_review');
    expect(fallbackResult.result.suggestedMatches?.length).toBeGreaterThan(0);
  });
});

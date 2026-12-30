import {describe, expect, it, vi} from 'vitest';
import {
  cleanCollectorNumber,
  getInventoryCardName,
  getInventoryCollectorNumber,
  normalizeInventoryItemForWrite,
  stripTrailingCollectorNumber,
  stripTrailingSetCode,
} from '@/src/lib/inventory/normalize';
import {resolveCatalogAndVisualVerification} from '@/src/lib/gemini/server';
import type {GeminiCardScanResult} from '@/src/lib/scanning/classification';
import {sanitizeRarityValue} from '@/src/lib/scanning/decode-card-identifiers';
import {resolveReadableSetInfo} from '@/src/lib/scanning/printingDisplay';
import type {InventoryItem} from '@/src/types/domain';

function makeScanResult(overrides: Partial<GeminiCardScanResult> = {}): GeminiCardScanResult {
  return {
    game: 'Pokémon',
    cardName: 'Kommo-o - 143/128',
    setName: '30th Celebration (30C)',
    setCode: '30C',
    collectorNumber: '#143/128',
    cardNumberNumerator: '143',
    cardNumberDenominator: '128',
    rarity: null,
    finish: 'holo',
    allowedFinishes: ['holo'],
    autoLocked: false,
    needsFinishReview: false,
    language: 'EN',
    languageConfidence: 99,
    year: 2026,
    conditionEstimate: 'Near Mint',
    imageQuality: 'good',
    confidence: 0.94,
    diagnosticReason: '',
    identifiersRead: {
      setSymbolDescription: '30C',
      setCodeLocation: 'bottom-left',
      rarityIndicatorDescription: '1 gold star',
      copyrightLine: '2026 Pokémon',
      foilCueDescription: 'holo',
    },
    ...overrides,
  };
}

describe('scan-to-inventory mapping, set canonicalization, and rarity normalization', () => {
  it('strips trailing collector numbers, leading #, and parenthetical set codes', () => {
    expect(stripTrailingCollectorNumber('Kommo-o - 143/128')).toBe('Kommo-o');
    expect(stripTrailingCollectorNumber('Probopass – 096/088')).toBe('Probopass');
    expect(cleanCollectorNumber('#024/128')).toBe('024/128');
    expect(stripTrailingSetCode('30th Celebration (30C)')).toBe('30th Celebration');

    const normalized = normalizeInventoryItemForWrite({
      title: 'Kommo-o - 143/128',
      card_number: '#143/128',
      rarity: '1 gold star',
    });
    expect(normalized.card_name).toBe('Kommo-o');
    expect(normalized.title).toBe('Kommo-o');
    expect(normalized.collector_number).toBe('143/128');
    expect(normalized.card_number).toBe('143/128');
    expect(normalized.rarity).toBe('Illustration Rare');

    // UI read fallbacks
    const legacyItem = {
      title: 'Probopass - 096/088',
      card_name: null,
      card_number: '#096/088',
      collector_number: null,
    } as Pick<InventoryItem, 'card_name' | 'title' | 'collector_number' | 'card_number'>;
    expect(getInventoryCardName(legacyItem)).toBe('Probopass');
    expect(getInventoryCollectorNumber(legacyItem)).toBe('096/088');
  });

  it('normalizes rarity aliases, catalog fallback, and unknown labels without coercing to null', () => {
    expect(sanitizeRarityValue('Illustration Rare')).toBe('Illustration Rare');
    expect(sanitizeRarityValue('IR')).toBe('Illustration Rare');
    expect(sanitizeRarityValue('1 gold star')).toBe('Illustration Rare');
    expect(sanitizeRarityValue('single gold star')).toBe('Illustration Rare');
    expect(sanitizeRarityValue('Special Illustration Rare')).toBe('Special Illustration Rare');
    expect(sanitizeRarityValue('two_gold-stars')).toBe('Special Illustration Rare');
    expect(sanitizeRarityValue('black star promo')).toBe('Promo');
    expect(sanitizeRarityValue(null, 'Illustration Rare')).toBe('Illustration Rare');

    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    expect(sanitizeRarityValue('Mega Hyper Rare')).toBe('Mega Hyper Rare');
    expect(infoSpy).toHaveBeenCalledWith(
      '[DeckLedger:RarityReview] Unmapped rarity label:',
      expect.objectContaining({cleaned: 'Mega Hyper Rare'}),
    );
    infoSpy.mockRestore();
  });

  it('canonicalizes C864 to 30C and resolves Kommo-o 143/128, Pikachu 024/128, and Probopass 096/088 with non-blank rarity', async () => {
    const setInfo = resolveReadableSetInfo({
      game: 'Pokémon',
      setCode: 'C864',
      setName: null,
      collectorNumber: '024/128',
    });
    expect(setInfo.setCode).toBe('30C');
    expect(setInfo.setName).toBe('30th Celebration');

    const kommo = await resolveCatalogAndVisualVerification({
      result: makeScanResult({
        cardName: 'Kommo-o - 143/128',
        setCode: '30C',
        setName: '30th Celebration (30C)',
        collectorNumber: '#143/128',
        rarity: null,
      }),
      crops: [],
      route: 'test/kommo-o',
    });
    expect(kommo.catalogVerification.matched).toBe(true);
    expect(kommo.result.cardName).toBe('Kommo-o');
    expect(kommo.result.collectorNumber).toBe('143/128');
    expect(kommo.result.setCode).toBe('30C');
    expect(kommo.result.setName).toBe('30th Celebration');
    expect(kommo.result.rarity).toBe('Illustration Rare');

    const pikachu = await resolveCatalogAndVisualVerification({
      result: makeScanResult({
        cardName: 'Pikachu',
        setCode: 'C864',
        setName: 'Promo',
        collectorNumber: '#024/128',
        rarity: null,
      }),
      crops: [],
      route: 'test/pikachu-30c',
    });
    expect(pikachu.catalogVerification.matched).toBe(true);
    expect(pikachu.result.setCode).toBe('30C');
    expect(pikachu.result.setName).toBe('30th Celebration');
    expect(pikachu.result.rarity).toBe('Common');

    const probopass = await resolveCatalogAndVisualVerification({
      result: makeScanResult({
        cardName: 'Probopass - 096/088',
        setCode: 'POR',
        setName: 'Perfect Order',
        collectorNumber: '096/088',
        rarity: '1 gold star',
      }),
      crops: [],
      route: 'test/probopass',
    });
    expect(probopass.catalogVerification.matched).toBe(true);
    expect(probopass.result.cardName).toBe('Probopass');
    expect(probopass.result.setCode).toBe('POR');
    expect(probopass.result.rarity).toBe('Illustration Rare');
  });
});

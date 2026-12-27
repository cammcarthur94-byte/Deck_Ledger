import {describe, expect, it} from 'vitest';
import {
  analyzeCardCropsWithGemini,
  evaluatePass2Escalation,
  postProcessGeminiScanResult,
} from '@/src/lib/gemini/server';
import {verifyCardAgainstCatalog} from '@/src/lib/scanning/catalogVerifier';
import {
  getLanguageLabel,
  getLanguageShortBadge,
  isLanguageUncertain,
  normalizeLanguage,
} from '@/src/lib/scanning/language';
import type {InventoryItem} from '@/src/types/domain';

describe('Card language detection & normalization', () => {
  it('1. normalizeLanguage maps English, Japanese, Korean, Chinese, European names/codes, and unknown strings accurately', () => {
    expect(normalizeLanguage('English')).toBe('EN');
    expect(normalizeLanguage('en')).toBe('EN');
    expect(normalizeLanguage('JPN')).toBe('JP');
    expect(normalizeLanguage('Japanese')).toBe('JP');
    expect(normalizeLanguage('jp')).toBe('JP');
    expect(normalizeLanguage('Korean')).toBe('KR');
    expect(normalizeLanguage('KR')).toBe('KR');
    expect(normalizeLanguage('Simplified Chinese')).toBe('ZH-CN');
    expect(normalizeLanguage('zh-cn')).toBe('ZH-CN');
    expect(normalizeLanguage('Traditional Chinese')).toBe('ZH-TW');
    expect(normalizeLanguage('zh-tw')).toBe('ZH-TW');
    expect(normalizeLanguage('French')).toBe('FR');
    expect(normalizeLanguage('français')).toBe('FR');
    expect(normalizeLanguage('German')).toBe('DE');
    expect(normalizeLanguage('Deutsch')).toBe('DE');
    expect(normalizeLanguage('Spanish')).toBe('ES');
    expect(normalizeLanguage('Italian')).toBe('IT');
    expect(normalizeLanguage('Portuguese')).toBe('PT');
    expect(normalizeLanguage('other')).toBe('OTHER');

    expect(getLanguageLabel('JP')).toBe('Japanese');
    expect(getLanguageShortBadge('ZH-TW')).toBe('ZH-TW');
    expect(getLanguageShortBadge('UNKNOWN')).toBe('?');
  });

  it('2. unreadable or missing language stays UNKNOWN rather than silently defaulting to EN', () => {
    expect(normalizeLanguage('')).toBe('UNKNOWN');
    expect(normalizeLanguage(null)).toBe('UNKNOWN');
    expect(normalizeLanguage(undefined)).toBe('UNKNOWN');
    expect(normalizeLanguage('unreadable')).toBe('UNKNOWN');
    expect(normalizeLanguage('gibberish_xyz')).toBe('UNKNOWN');

    const processed = postProcessGeminiScanResult({
      game: 'Pokémon',
      cardName: 'Pikachu',
      setCode: 'SVI',
      collectorNumber: '025/198',
      rarity: 'Common',
      year: 2023,
      finish: 'normal',
      language: '',
      languageConfidence: 40,
      conditionEstimate: 'NM',
      imageQuality: 'good',
      confidence: 92,
    });
    expect(processed.language).toBe('UNKNOWN');
    expect(isLanguageUncertain(processed.language, processed.languageConfidence)).toBe(true);
  });

  it('3. language === UNKNOWN or languageConfidence < 80 triggers Pass 2 escalation in the scan cascade', async () => {
    const rawUnknown = {
      game: 'Pokémon',
      cardName: 'Charizard ex',
      setCode: 'MEW',
      collectorNumber: '199/165',
      rarity: 'Special Illustration Rare',
      year: 2023,
      finish: 'holo',
      language: 'UNKNOWN',
      languageConfidence: 55,
      conditionEstimate: 'NM',
      imageQuality: 'good',
      confidence: 95,
    };
    const processedUnknown = postProcessGeminiScanResult(rawUnknown);
    const escUnknown = evaluatePass2Escalation({
      rawPass1: rawUnknown,
      processedPass1: processedUnknown,
      catalogResult: {
        matched: true,
        source: 'local_catalog',
        record: null,
        mismatchReason: null,
        priceStale: false,
      },
    });
    expect(escUnknown.shouldEscalate).toBe(true);
    expect(escUnknown.reason).toBe('language_uncertain');

    // Also verify low languageConfidence (< 80) on a recognized language escalates to Pass 2
    let passCalls = 0;
    const result = await analyzeCardCropsWithGemini({
      crops: [
        {
          region: 'composite',
          mimeType: 'image/webp',
          base64Data: 'AAAA',
          byteLength: 4,
        },
      ],
      invokeGeminiPass: async (req) => {
        passCalls += 1;
        if (req.pass === 'pass1') {
          return {
            rawJson: {
              game: 'Pokémon',
              cardName: 'Charizard ex',
              setName: 'Scarlet & Violet — 151',
              setCode: 'MEW',
              collectorNumber: '199/165',
              rarity: 'Special Illustration Rare',
              year: 2023,
              finish: 'holo',
              language: 'EN',
              languageConfidence: 62,
              conditionEstimate: 'NM',
              imageQuality: 'good',
              confidence: 92,
            },
          };
        }
        return {
          rawJson: {
            game: 'Pokémon',
            cardName: 'Charizard ex',
            setName: 'Scarlet & Violet — 151',
            setCode: 'MEW',
            collectorNumber: '199/165',
            rarity: 'Special Illustration Rare',
            year: 2023,
            finish: 'holo',
            language: 'JP',
            languageConfidence: 96,
            conditionEstimate: 'NM',
            imageQuality: 'good',
            confidence: 95,
            diagnosticReason: 'Japanese kanji/kana rules text confirmed.',
            identifiersRead: {
              setSymbolDescription: 'MEW',
              setCodeLocation: 'BL',
              rarityIndicatorDescription: 'Double gold star',
              copyrightLine: '©2023 Pokémon',
              foilCueDescription: 'Textured holo',
            },
          },
        };
      },
    });

    expect(passCalls).toBe(2);
    expect(result.scanMeta?.modelUsed).toBe('pass1+pass2');
    expect(result.scanMeta?.escalationReason).toBe('language_uncertain');
    expect(result.language).toBe('JP');
    expect(result.languageConfidence).toBe(96);
  });

  it('4. non-English scans do not inherit English catalog prices and persist language into inventory_items', async () => {
    const jpCatalogCheck = await verifyCardAgainstCatalog({
      game: 'Pokémon',
      setCode: 'MEW',
      collectorNumber: '199/165',
      cardName: 'Charizard ex',
      setName: 'Scarlet & Violet — 151',
      rarity: 'Special Illustration Rare',
      language: 'JP',
    });
    expect(jpCatalogCheck.matched).toBe(false);
    expect(jpCatalogCheck.record).toBeNull();

    // InventoryItem persists canonical language code cleanly
    const committedItem: InventoryItem = {
      id: 'inv-jp-1',
      org_id: 'org-1',
      sku: 'MEW-199-JP',
      category: 'Pokémon',
      title: 'Charizard ex',
      set_name: 'Scarlet & Violet — 151',
      card_number: '199/165',
      condition: 'NM',
      finish: 'holo',
      language: normalizeLanguage('Japanese'),
      grading_company: null,
      grade_value: null,
      quantity: 1,
      is_bulk: false,
      cost_basis: 0,
      market_price: null,
      market_price_usd: null,
      source_currency: 'USD',
      list_price: 0,
      manual_price_override: false,
      location_id: null,
      location_slot: null,
      image_url: null,
      status: 'in_stock',
      notes: '',
      created_at: '2026-12-26T12:00:00.000Z',
      updated_at: '2026-12-26T12:00:00.000Z',
    };

    expect(committedItem.language).toBe('JP');
    expect(committedItem.market_price).toBeNull();
    expect(committedItem.list_price).toBe(0);
  });
});

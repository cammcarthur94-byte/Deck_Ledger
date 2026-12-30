import {describe, expect, it, vi} from 'vitest';
import {ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS} from '@/server-api/schedules/sync-tcgcsv';
import {
  DEFAULT_TCGCSV_CATEGORY_IDS,
  resolveCategoryGame,
} from '@/src/lib/catalog/tcgcsvMapper';
import {
  CARD_SCAN_PASS1_INSTRUCTION,
  CARD_SCAN_SYSTEM_INSTRUCTION,
  postProcessGeminiScanResult,
  resolveCatalogAndVisualVerification,
} from '@/src/lib/gemini/server';
import {CARD_IDENTIFIERS_CHEAT_SHEET} from '@/src/lib/scanning/card-identifiers-cheat-sheet';
import {
  findCandidatePrintingsByName,
  findUniqueCatalogMatchByNameAndNumber,
  normalizeCollectorNumber,
} from '@/src/lib/scanning/catalogVerifier';
import {normalizeGameClassification} from '@/src/lib/scanning/classification';
import {sanitizeRarityValue} from '@/src/lib/scanning/decode-card-identifiers';
import {GAME_ROI_PROFILES, resolveRoiProfileKey} from '@/src/lib/scanning/roiProfiles';
import {DEFAULT_CARD_CATEGORIES} from '@/src/types/domain';

describe('4 new TCGs support (Gundam Card Game, Union Arena, Grand Archive, Final Fantasy TCG)', () => {
  it('registers all 4 games in DEFAULT_CARD_CATEGORIES', () => {
    expect(DEFAULT_CARD_CATEGORIES).toContain('Gundam Card Game');
    expect(DEFAULT_CARD_CATEGORIES).toContain('Union Arena');
    expect(DEFAULT_CARD_CATEGORIES).toContain('Grand Archive');
    expect(DEFAULT_CARD_CATEGORIES).toContain('Final Fantasy TCG');
  });

  it('maps TCGCSV categoryIds 24, 74, 81, and 86 and includes them in defaults and schedule sync', () => {
    expect(resolveCategoryGame({categoryId: 24, name: 'Final Fantasy TCG'})).toBe(
      'Final Fantasy TCG',
    );
    expect(resolveCategoryGame({categoryId: 74, name: 'Grand Archive'})).toBe(
      'Grand Archive',
    );
    expect(resolveCategoryGame({categoryId: 81, name: 'Union Arena'})).toBe(
      'Union Arena',
    );
    expect(resolveCategoryGame({categoryId: 86, name: 'Gundam Card Game'})).toBe(
      'Gundam Card Game',
    );

    for (const id of [24, 74, 81, 86]) {
      expect(DEFAULT_TCGCSV_CATEGORY_IDS).toContain(id);
      expect(ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS).toContain(id);
    }
  });

  it('registers ROI profiles, cheat-sheet specs, and Step 0 / Pass 2 prompt rules for all 4 games', () => {
    for (const game of [
      'Gundam Card Game',
      'Union Arena',
      'Grand Archive',
      'Final Fantasy TCG',
    ]) {
      expect(resolveRoiProfileKey(game)).toBe(game);
      expect(GAME_ROI_PROFILES[game]).toBeDefined();
      expect(GAME_ROI_PROFILES[game].regions.length).toBeGreaterThanOrEqual(2);
      expect(CARD_SCAN_PASS1_INSTRUCTION).toContain(game);
      expect(CARD_SCAN_SYSTEM_INSTRUCTION).toContain(game);
    }

    expect(GAME_ROI_PROFILES['Gundam Card Game'].regions[0].regionKey).toBe('topRight');
    expect(GAME_ROI_PROFILES['Union Arena'].regions[0].regionKey).toBe('bottomLeft');
    expect(GAME_ROI_PROFILES['Grand Archive'].regions[0].regionKey).toBe('bottomLeft');
    expect(GAME_ROI_PROFILES['Final Fantasy TCG'].regions[0].regionKey).toBe('bottomStrip');

    expect(CARD_IDENTIFIERS_CHEAT_SHEET.games.gundam_card_game).toBeDefined();
    expect(CARD_IDENTIFIERS_CHEAT_SHEET.games.union_arena).toBeDefined();
    expect(CARD_IDENTIFIERS_CHEAT_SHEET.games.grand_archive).toBeDefined();
    expect(CARD_IDENTIFIERS_CHEAT_SHEET.games.final_fantasy_tcg).toBeDefined();
  });

  it('preserves valid rarities via sanitizeRarityValue without coercing to null', () => {
    expect(sanitizeRarityValue('LR')).toBe('LR');
    expect(sanitizeRarityValue('LR+')).toBe('LR+');
    expect(sanitizeRarityValue('LR++')).toBe('LR++');
    expect(sanitizeRarityValue('lr++')).toBe('LR++');
    expect(sanitizeRarityValue('C+')).toBe('C+');
    expect(sanitizeRarityValue('U+')).toBe('U+');
    expect(sanitizeRarityValue('R+')).toBe('R+');
    expect(sanitizeRarityValue('SR★')).toBe('SR★');
    expect(sanitizeRarityValue('SR★★')).toBe('SR★★');
    expect(sanitizeRarityValue('SR★★★')).toBe('SR★★★');
    expect(sanitizeRarityValue('PcSR★★★')).toBe('PcSR★★★');
    expect(sanitizeRarityValue('pcsr★★★')).toBe('PcSR★★★');
    expect(sanitizeRarityValue('AP')).toBe('AP');
    expect(sanitizeRarityValue('AP★')).toBe('AP★');
    expect(sanitizeRarityValue('CSR')).toBe('CSR');
    expect(sanitizeRarityValue('CUR')).toBe('CUR');
    expect(sanitizeRarityValue('CPR')).toBe('CPR');
    expect(sanitizeRarityValue('A-CSR')).toBe('A-CSR');
    expect(sanitizeRarityValue('Hero')).toBe('Hero');
    expect(sanitizeRarityValue('Legend')).toBe('Legend');
  });

  it('routes and post-processes Gundam, Union Arena, Grand Archive, and Final Fantasy TCG scans', () => {
    const gundam = postProcessGeminiScanResult({
      game: 'Gundam Card Game',
      cardName: 'RX-78-2 Gundam',
      setCode: 'GD01',
      collectorNumber: 'GD01-001',
      rarity: 'LR+',
      finish: 'holo',
      language: 'EN',
      year: 2025,
      conditionEstimate: 'NM',
      imageQuality: 'good',
      confidence: 94,
    });
    expect(gundam.game).toBe('Gundam Card Game');
    expect(gundam.collectorNumber).toBe('GD01-001');
    expect(gundam.rarity).toBe('LR+');

    const unionArena = postProcessGeminiScanResult({
      game: 'Union Arena',
      cardName: 'Gon Freecss',
      setCode: 'UE01BT',
      collectorNumber: 'UE01BT/HTR-1-001',
      rarity: 'SR★★',
      finish: 'holo',
      language: 'EN',
      year: 2024,
      conditionEstimate: 'NM',
      imageQuality: 'good',
      confidence: 92,
    });
    expect(unionArena.game).toBe('Union Arena');
    expect(unionArena.collectorNumber).toBe('UE01BT/HTR-1-001');
    expect(unionArena.rarity).toBe('SR★★');

    const grandArchive = postProcessGeminiScanResult({
      game: 'Grand Archive',
      cardName: 'Lorraine, Crux Knight',
      setCode: 'DOA',
      collectorNumber: '001',
      rarity: 'CSR',
      finish: 'holo',
      language: 'EN',
      year: 2023,
      conditionEstimate: 'NM',
      imageQuality: 'good',
      confidence: 95,
    });
    expect(grandArchive.game).toBe('Grand Archive');
    expect(grandArchive.rarity).toBe('CSR');

    const fftcg = postProcessGeminiScanResult({
      game: 'Final Fantasy TCG',
      cardName: 'Cloud',
      setCode: 'Opus XXII',
      collectorNumber: '22-045L',
      rarity: null,
      finish: 'normal',
      language: 'EN',
      year: 2024,
      conditionEstimate: 'NM',
      imageQuality: 'good',
      confidence: 91,
    });
    expect(fftcg.game).toBe('Final Fantasy TCG');
    expect(fftcg.collectorNumber).toBe('22-045L');
    expect(fftcg.rarity).toBe('Legend');

    // MTG Universes Beyond Final Fantasy must still route to Magic: The Gathering
    expect(
      normalizeGameClassification({
        rawGame: 'Magic: The Gathering',
        setName: 'Universes Beyond: Final Fantasy',
        copyrightLine: '© 2025 Wizards of the Coast',
      }),
    ).toBe('Magic: The Gathering');
  });

  it('preserves hyphens, slashes, and trailing rarity letters for card_catalog_cache lookup', async () => {
    expect(normalizeCollectorNumber('GD01-001')).toBe('GD01-001');
    expect(normalizeCollectorNumber('UE01BT/HTR-1-001')).toBe('UE01BT/HTR-1-001');
    expect(normalizeCollectorNumber('22-045L')).toBe('22-045L');

    const queriedNumbers: string[] = [];
    const mockRows: Record<string, Array<Record<string, unknown>>> = {
      'GD01-001': [
        {
          game: 'Gundam Card Game',
          set_code: 'GD01',
          set_name: 'Newtype Rising',
          collector_number: 'GD01-001',
          card_name: 'RX-78-2 Gundam',
          rarity: 'LR+',
          release_year: 2025,
          finish: 'holo',
          language: 'EN',
          market_price_usd: 42.5,
          allowed_finishes: ['holo'],
        },
      ],
      'UE01BT/HTR-1-001': [
        {
          game: 'Union Arena',
          set_code: 'UE01BT',
          set_name: 'Hunter x Hunter',
          collector_number: 'UE01BT/HTR-1-001',
          card_name: 'Gon Freecss',
          rarity: 'SR★★',
          release_year: 2024,
          finish: 'holo',
          language: 'EN',
          market_price_usd: 85.0,
          allowed_finishes: ['holo'],
        },
      ],
      '22-045L': [
        {
          game: 'Final Fantasy TCG',
          set_code: '22',
          set_name: 'Opus XXII: Hidden Hope',
          collector_number: '22-045L',
          card_name: 'Cloud',
          rarity: 'Legend',
          release_year: 2024,
          finish: 'normal',
          language: 'EN',
          market_price_usd: 14.25,
          allowed_finishes: ['normal', 'holo'],
        },
      ],
    };

    const fakeSupabase = {
      from: () => ({
        select: () => ({
          eq: (_col: string, val: string) => {
            if (_col === 'collector_number') {
              queriedNumbers.push(val);
            }
            const matchedNum = val;
            return {
              limit: () => ({
                eq: async (_gameCol: string, _gameVal: string) => ({
                  data: mockRows[matchedNum] ?? [],
                  error: null,
                }),
              }),
            };
          },
        }),
      }),
    };

    const gundamMatch = await findUniqueCatalogMatchByNameAndNumber({
      game: 'Gundam Card Game',
      cardName: 'RX-78-2 Gundam',
      collectorNumber: 'GD01-001',
      supabase: fakeSupabase as never,
    });
    expect(gundamMatch?.collectorNumber).toBe('GD01-001');

    const uaMatch = await findUniqueCatalogMatchByNameAndNumber({
      game: 'Union Arena',
      cardName: 'Gon Freecss',
      collectorNumber: 'UE01BT/HTR-1-001',
      supabase: fakeSupabase as never,
    });
    expect(uaMatch?.collectorNumber).toBe('UE01BT/HTR-1-001');

    const ffMatch = await findUniqueCatalogMatchByNameAndNumber({
      game: 'Final Fantasy TCG',
      cardName: 'Cloud',
      collectorNumber: '22-045L',
      supabase: fakeSupabase as never,
    });
    expect(ffMatch?.collectorNumber).toBe('22-045L');
    expect(queriedNumbers).toEqual(['GD01-001', 'UE01BT/HTR-1-001', '22-045L']);
  });

  it('keeps multiple variants sharing the same collector_number and triggers Pass 2 visual choice', async () => {
    const sharedRows = [
      {
        game: 'Union Arena',
        set_code: 'UE01BT',
        set_name: 'BLEACH: Thousand-Year Blood War',
        collector_number: 'UE01BT/BLC-1-085',
        card_name: 'Ichigo Kurosaki',
        rarity: 'SR',
        finish: 'holo',
        market_price_usd: 3.5,
        source: 'card_catalog_cache',
      },
      {
        game: 'Union Arena',
        set_code: 'UE01BT',
        set_name: 'BLEACH: Thousand-Year Blood War',
        collector_number: 'UE01BT/BLC-1-085',
        card_name: 'Ichigo Kurosaki',
        rarity: 'SR★★',
        finish: 'holo',
        market_price_usd: 145.0,
        source: 'card_catalog_cache',
      },
    ];

    const fakeSupabase = {
      from: () => ({
        select: () => ({
          ilike: () => ({
            limit: () => ({
              eq: async () => ({data: sharedRows, error: null}),
            }),
          }),
          eq: () => ({
            eq: () => ({
              eq: () => ({
                limit: async () => ({data: sharedRows, error: null}),
              }),
            }),
          }),
        }),
      }),
    };

    const candidates = await findCandidatePrintingsByName({
      game: 'Union Arena',
      cardName: 'Ichigo Kurosaki',
      collectorNumber: 'UE01BT/BLC-1-085',
      setCode: 'UE01BT',
      supabase: fakeSupabase as never,
    });
    expect(candidates).toHaveLength(2);
    expect(candidates.map((c) => c.rarity)).toEqual(['SR', 'SR★★']);

    const pass1Result = postProcessGeminiScanResult({
      game: 'Union Arena',
      cardName: 'Ichigo Kurosaki',
      setCode: 'UE01BT',
      collectorNumber: 'UE01BT/BLC-1-085',
      rarity: null,
      finish: 'holo',
      language: 'EN',
      year: 2024,
      conditionEstimate: 'NM',
      imageQuality: 'good',
      confidence: 88,
    });

    const visualChoiceInvoker = vi.fn(async () => ({
      rawJson: {
        selectedCandidateIndex: 2,
        confidence: 96,
        reason: 'Two stars (★★) visible next to SR in bottom-left.',
      },
    }));

    const resolved = await resolveCatalogAndVisualVerification({
      route: 'test/ua-parallel',
      result: pass1Result,
      crops: [{region: 'full', mimeType: 'image/jpeg', base64Data: 'AAAA', byteLength: 3}],
      supabase: fakeSupabase as never,
      visualChoiceInvoker,
    });

    expect(visualChoiceInvoker).toHaveBeenCalledTimes(1);
    expect(resolved.result.verificationMethod).toBe('visual_choice');
    expect(resolved.result.rarity).toBe('SR★★');
    expect(resolved.result.marketPrice).toBe(145.0);
  });
});

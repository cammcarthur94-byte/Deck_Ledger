import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import {
  ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS,
  executeScheduledTcgcsvSync,
  HEAVY_TCGCSV_CATEGORY_IDS,
  resetScheduleSyncStateForTest,
  STANDARD_TCGCSV_CATEGORY_IDS,
} from '@/server-api/schedules/sync-tcgcsv';
import {executeHeavyTcgcsvSync} from '@/server-api/schedules/sync-tcgcsv-heavy';
import {executeStandardTcgcsvSync} from '@/server-api/schedules/sync-tcgcsv-standard';
import {verifyCronAuthorization} from '@/server-api/cron/sync-tcgcsv';
import {
  buildCatalogRows,
  DEFAULT_TCGCSV_CATEGORY_IDS,
  extractExtendedData,
  normalizeSubTypeToFinish,
  type CardCatalogCacheRow,
  type TcgcsvGroup,
  type TcgcsvPrice,
  type TcgcsvProduct,
} from '@/src/lib/catalog/tcgcsvMapper';
import {runTcgcsvSync, type TcgcsvFetchFn} from '@/src/lib/catalog/tcgcsvSync';

const originalSupabaseEnv = {
  url: process.env.SUPABASE_URL,
  key: process.env.SUPABASE_SERVICE_ROLE_KEY,
};

beforeAll(() => {
  // Schedule tests mock the sync engine; the handler only checks env presence.
  if (!process.env.SUPABASE_URL) process.env.SUPABASE_URL = 'https://test.supabase.co';
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  }
});

afterAll(() => {
  if (originalSupabaseEnv.url === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = originalSupabaseEnv.url;
  if (originalSupabaseEnv.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = originalSupabaseEnv.key;
});

describe('TCGCSV Catalog & Price Mapper', () => {
  it('enables the Big 5 games by default in the configurable category map', () => {
    expect(DEFAULT_TCGCSV_CATEGORY_IDS).toEqual([3, 1, 2, 71, 68, 81, 86, 74, 24]);
  });

  it('normalizeSubTypeToFinish maps Normal, Holofoil, Reverse Holofoil, Etched Foil, and unknown variants accurately', () => {
    expect(normalizeSubTypeToFinish('Normal')).toBe('normal');
    expect(normalizeSubTypeToFinish('Unlimited')).toBe('normal');
    expect(normalizeSubTypeToFinish('1st Edition')).toBe('normal');

    expect(normalizeSubTypeToFinish('Holofoil')).toBe('holo');
    expect(normalizeSubTypeToFinish('Foil')).toBe('holo');
    expect(normalizeSubTypeToFinish('1st Edition Holofoil')).toBe('holo');
    expect(normalizeSubTypeToFinish('Cold Foil')).toBe('holo');

    expect(normalizeSubTypeToFinish('Reverse Holofoil')).toBe('reverse_holo');
    expect(normalizeSubTypeToFinish('Reverse Holo')).toBe('reverse_holo');
    expect(normalizeSubTypeToFinish('Master Ball Pattern')).toBe('reverse_holo');

    expect(normalizeSubTypeToFinish('Etched Foil')).toBe('etched');
    expect(normalizeSubTypeToFinish('Foil Etched')).toBe('etched');

    expect(normalizeSubTypeToFinish('Mystery Special Print')).toBe('unknown');
    expect(normalizeSubTypeToFinish('')).toBe('unknown');
    expect(normalizeSubTypeToFinish(null)).toBe('unknown');
  });

  it('extractExtendedData pulls collectorNumber and rarity when present and returns null when missing', () => {
    const fullCard: TcgcsvProduct = {
      productId: 516672,
      name: 'Pikachu',
      extendedData: [
        {name: 'Number', displayName: 'Card Number', value: '025/165'},
        {name: 'Rarity', displayName: 'Rarity', value: 'Common'},
        {name: 'Card Type', displayName: 'Card Type', value: 'Lightning'},
      ],
    };

    const extracted = extractExtendedData(fullCard);
    expect(extracted.collectorNumber).toBe('025/165');
    expect(extracted.rarity).toBe('Common');
    expect(extracted.cardType).toBe('Lightning');
    expect(extracted.isSealed).toBe(false);
    expect(extracted.productType).toBe('card');

    const minimalCard: TcgcsvProduct = {
      productId: 516673,
      name: 'Promotional Pikachu',
      extendedData: [{name: 'Card Type', displayName: 'Card Type', value: 'Lightning'}],
    };

    const missingMeta = extractExtendedData(minimalCard);
    expect(missingMeta.collectorNumber).toBeNull();
    expect(missingMeta.rarity).toBeNull();
    expect(missingMeta.isSealed).toBe(false);

    const sealedBox: TcgcsvProduct = {
      productId: 516999,
      name: 'Scarlet & Violet 151 Elite Trainer Box',
      extendedData: [{name: 'UPC', displayName: 'UPC', value: '820650853159'}],
    };

    const sealedExtracted = extractExtendedData(sealedBox);
    expect(sealedExtracted.collectorNumber).toBeNull();
    expect(sealedExtracted.rarity).toBeNull();
    expect(sealedExtracted.isSealed).toBe(true);
    expect(sealedExtracted.productType).toBe('sealed');
  });

  it('buildCatalogRows joins one product with multiple price rows and populates allowed_finishes on both while skipping sealed items', () => {
    const group: TcgcsvGroup = {
      groupId: 23237,
      name: 'Scarlet & Violet—151',
      abbreviation: 'MEW',
      publishedOn: '2023-09-22T00:00:00',
      categoryId: 3,
    };

    const products: TcgcsvProduct[] = [
      {
        productId: 516672,
        name: 'Bulbasaur',
        imageUrl: 'https://product-images.tcgplayer.com/fit-in/400x400/516672.jpg',
        categoryId: 3,
        groupId: 23237,
        extendedData: [
          {name: 'Number', displayName: 'Card Number', value: '001/165'},
          {name: 'Rarity', displayName: 'Rarity', value: 'Common'},
        ],
      },
      {
        productId: 516999,
        name: '151 Booster Bundle',
        categoryId: 3,
        groupId: 23237,
        extendedData: [],
      },
    ];

    const prices: TcgcsvPrice[] = [
      {
        productId: 516672,
        subTypeName: 'Normal',
        marketPrice: 0.28,
        lowPrice: 0.1,
        midPrice: 0.35,
        highPrice: 1.99,
        directLowPrice: 0.25,
      },
      {
        productId: 516672,
        subTypeName: 'Reverse Holofoil',
        marketPrice: 0.92,
        lowPrice: 0.5,
        midPrice: 1.0,
        highPrice: 3.5,
        directLowPrice: 0.85,
      },
      {
        productId: 516999,
        subTypeName: 'Normal',
        marketPrice: 44.99,
      },
    ];

    const built = buildCatalogRows('Pokémon', group, products, prices, {
      categoryId: 3,
      nowIso: '2026-12-26T09:00:00.000Z',
    });

    expect(built.cardsProcessed).toBe(1);
    expect(built.sealedSkipped).toBe(1);
    expect(built.rows).toHaveLength(2);

    const normalRow = built.rows.find((r) => r.finish === 'normal');
    const reverseRow = built.rows.find((r) => r.finish === 'reverse_holo');

    expect(normalRow).toBeDefined();
    expect(reverseRow).toBeDefined();
    expect(normalRow?.allowed_finishes).toEqual(['normal', 'reverse_holo']);
    expect(reverseRow?.allowed_finishes).toEqual(['normal', 'reverse_holo']);
    expect(normalRow?.set_code).toBe('MEW');
    expect(normalRow?.collector_number).toBe('001/165');
    expect(normalRow?.rarity).toBe('Common');
    expect(normalRow?.release_year).toBe(2023);
    expect(normalRow?.market_price_usd).toBe(0.28);
    expect(reverseRow?.market_price_usd).toBe(0.92);
  });

  it('keeps missing or null marketPrice strictly null and never fabricates 0', () => {
    const group: TcgcsvGroup = {
      groupId: 23500,
      name: 'Promo Set',
      abbreviation: 'PRM',
      categoryId: 3,
    };

    const products: TcgcsvProduct[] = [
      {
        productId: 900001,
        name: 'Staff Promo Charizard',
        extendedData: [
          {name: 'Number', displayName: 'Card Number', value: 'SWSH999'},
          {name: 'Rarity', displayName: 'Rarity', value: 'Promo'},
        ],
      },
    ];

    const prices: TcgcsvPrice[] = [
      {
        productId: 900001,
        subTypeName: 'Holofoil',
        marketPrice: null,
        lowPrice: 120.0,
        midPrice: null,
        highPrice: 250.0,
        directLowPrice: null,
      },
    ];

    const built = buildCatalogRows('Pokémon', group, products, prices, {categoryId: 3});
    expect(built.rows).toHaveLength(1);
    expect(built.rows[0].finish).toBe('holo');
    expect(built.rows[0].market_price_usd).toBeNull();
    expect(built.rows[0].mid_price_usd).toBeNull();
    expect(built.rows[0].direct_low_price_usd).toBeNull();
    expect(built.rows[0].low_price_usd).toBe(120);
  });
});

describe('TCGCSV Sync Engine & Cron Auth', () => {
  it('skips empty group HTTP 404 responses gracefully without aborting the sync', async () => {
    const upsertedBatches: CardCatalogCacheRow[][] = [];

    const mockFetch: TcgcsvFetchFn = vi.fn(async (input) => {
      const url = String(input);

      if (url.endsWith('/categories')) {
        return new Response(
          JSON.stringify({
            success: true,
            results: [{categoryId: 3, name: 'Pokemon', displayName: 'Pokemon'}],
          }),
          {status: 200},
        );
      }

      if (url.endsWith('/3/groups')) {
        return new Response(
          JSON.stringify({
            success: true,
            results: [
              {groupId: 1001, name: 'Empty Future Set', abbreviation: 'EMP', categoryId: 3},
              {groupId: 1002, name: 'Scarlet & Violet—151', abbreviation: 'MEW', categoryId: 3},
            ],
          }),
          {status: 200},
        );
      }

      // Group 1001 returns HTTP 404 (empty group)
      if (url.includes('/3/1001/')) {
        return new Response('Not Found', {status: 404});
      }

      if (url.endsWith('/3/1002/products')) {
        return new Response(
          JSON.stringify({
            success: true,
            results: [
              {
                productId: 777101,
                name: 'Charizard ex',
                extendedData: [
                  {name: 'Number', displayName: 'Card Number', value: '199/165'},
                  {name: 'Rarity', displayName: 'Rarity', value: 'Special Illustration Rare'},
                ],
              },
            ],
          }),
          {status: 200},
        );
      }

      if (url.endsWith('/3/1002/prices')) {
        return new Response(
          JSON.stringify({
            success: true,
            results: [
              {
                productId: 777101,
                subTypeName: 'Holofoil',
                marketPrice: 148.5,
                lowPrice: 135.0,
                midPrice: 152.0,
                highPrice: 210.0,
                directLowPrice: 149.99,
              },
            ],
          }),
          {status: 200},
        );
      }

      return new Response('Unexpected URL', {status: 500});
    });

    const summary = await runTcgcsvSync({
      categoryIds: [3],
      concurrency: 2,
      baseRetryDelayMs: 0,
      fetchImpl: mockFetch,
      upsertBatch: async (rows) => {
        upsertedBatches.push(rows);
      },
    });

    expect(summary.errors).toHaveLength(0);
    expect(summary.categoriesSynced).toBe(1);
    expect(summary.groupsFetched).toBe(1);
    expect(summary.emptyGroupsSkipped).toBe(1);
    expect(summary.productsProcessed).toBe(1);
    expect(summary.rowsUpserted).toBe(1);
    expect(upsertedBatches).toHaveLength(1);
    expect(upsertedBatches[0][0].card_name).toBe('Charizard ex');
    expect(upsertedBatches[0][0].market_price_usd).toBe(148.5);
  });

  it('fails closed on Cron authorization unless Bearer CRON_SECRET matches exactly', () => {
    expect(verifyCronAuthorization(undefined, 'top-secret-cron-key')).toBe(false);
    expect(verifyCronAuthorization('Bearer top-secret-cron-key', undefined)).toBe(false);
    expect(verifyCronAuthorization('Bearer top-secret-cron-key', '')).toBe(false);
    expect(verifyCronAuthorization('Bearer wrong-key', 'top-secret-cron-key')).toBe(false);
    expect(verifyCronAuthorization('Basic top-secret-cron-key', 'top-secret-cron-key')).toBe(false);
    expect(verifyCronAuthorization('Bearer top-secret-cron-key', 'top-secret-cron-key')).toBe(true);
  });

  it('registers all 14 active TCGCSV categories on the Vercel Schedule and skips duplicate executionId deliveries', async () => {
    expect(ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS).toEqual([
      1, 2, 3, 24, 62, 63, 68, 71, 74, 79, 80, 81, 85, 86, 89, 93,
    ]);
    resetScheduleSyncStateForTest();

    const tcgcsvSyncMod = await import('@/src/lib/catalog/tcgcsvSync');
    const fxSyncMod = await import('@/src/lib/catalog/fxSync');
    const fxSpy = vi.spyOn(fxSyncMod, 'syncDailyFxRates').mockResolvedValue({
      source: 'frankfurter',
      rates: {CAD: 1.38, EUR: 0.92, GBP: 0.79},
      rowsUpserted: 3,
    });
    const spy = vi.spyOn(tcgcsvSyncMod, 'runTcgcsvSync').mockImplementation(async (opts) => ({
      dryRun: false,
      categoriesSynced: opts?.categoryIds?.length ?? 1,
      groupsFetched: 10,
      emptyGroupsSkipped: 0,
      sealedProductsSkipped: 1,
      productsProcessed: 25,
      rowsPrepared: 25,
      rowsUpserted: 25,
      errors: [],
      elapsedMs: 10,
      categoryReports: [],
    }));

    try {
      const first = await executeScheduledTcgcsvSync({
        executionId: 'exec-123',
        name: 'sync-tcgcsv',
        scheduledAt: new Date('2026-12-28T05:00:00-05:00'),
      });
      expect(first.skipped).toBe(false);
      expect(first.summary?.categoriesSynced).toBe(16);
      expect(spy).toHaveBeenCalledTimes(16);

      const duplicate = await executeScheduledTcgcsvSync({
        executionId: 'exec-123',
        name: 'sync-tcgcsv',
        scheduledAt: new Date('2026-12-28T05:00:00-05:00'),
      });
      expect(duplicate.skipped).toBe(true);
      expect(duplicate.reason).toBe('duplicate_execution_id');
      expect(spy).toHaveBeenCalledTimes(16);
    } finally {
      spy.mockRestore();
      fxSpy.mockRestore();
    }
  });

  it('isolates a single failing category so the schedule job completes without throwing', async () => {
    resetScheduleSyncStateForTest();
    const tcgcsvSyncMod = await import('@/src/lib/catalog/tcgcsvSync');
    const fxSyncMod = await import('@/src/lib/catalog/fxSync');
    const fxSpy = vi.spyOn(fxSyncMod, 'syncDailyFxRates').mockResolvedValue({
      source: 'frankfurter',
      rates: {CAD: 1.38, EUR: 0.92, GBP: 0.79},
      rowsUpserted: 3,
    });
    const spy = vi.spyOn(tcgcsvSyncMod, 'runTcgcsvSync').mockImplementation(async (opts) => {
      if (opts?.categoryIds?.[0] === 2) {
        throw new Error('Upstream TCGCSV 502');
      }
      return {
        dryRun: false,
        categoriesSynced: 1,
        groupsFetched: 2,
        emptyGroupsSkipped: 0,
        sealedProductsSkipped: 0,
        productsProcessed: 5,
        rowsPrepared: 5,
        rowsUpserted: 5,
        errors: [],
        elapsedMs: 5,
        categoryReports: [],
      };
    });

    try {
      const res = await executeScheduledTcgcsvSync({
        executionId: 'exec-partial-fail',
        name: 'sync-tcgcsv',
        scheduledAt: new Date('2026-12-28T05:00:00-05:00'),
      });
      expect(res.skipped).toBe(false);
      expect(res.summary?.categoriesSynced).toBe(15);
      expect(res.summary?.errors).toEqual(['Category 2: Upstream TCGCSV 502']);
    } finally {
      spy.mockRestore();
      fxSpy.mockRestore();
    }
  });

  it('splits HEAVY and STANDARD categories with zero overlap and complete 16-category coverage', () => {
    expect(HEAVY_TCGCSV_CATEGORY_IDS).toEqual([1, 2]);
    expect(STANDARD_TCGCSV_CATEGORY_IDS).toEqual([
      3, 24, 62, 63, 68, 71, 74, 79, 80, 81, 85, 86, 89, 93,
    ]);

    const heavySet = new Set<number>(HEAVY_TCGCSV_CATEGORY_IDS);
    const standardSet = new Set<number>(STANDARD_TCGCSV_CATEGORY_IDS);
    const overlap = [...heavySet].filter((id) => standardSet.has(id));
    expect(overlap).toEqual([]);

    const union = [...HEAVY_TCGCSV_CATEGORY_IDS, ...STANDARD_TCGCSV_CATEGORY_IDS].sort(
      (a, b) => a - b,
    );
    expect(union).toEqual([...ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS].sort((a, b) => a - b));
  });

  it('sync-tcgcsv-heavy syncs only [1, 2] and skips FX sync and repricing evaluation', async () => {
    resetScheduleSyncStateForTest();
    const tcgcsvSyncMod = await import('@/src/lib/catalog/tcgcsvSync');
    const fxSyncMod = await import('@/src/lib/catalog/fxSync');
    const repricingMod = await import('@/server-api/repricing/evaluate');

    const fxSpy = vi.spyOn(fxSyncMod, 'syncDailyFxRates').mockResolvedValue({
      source: 'frankfurter',
      rates: {CAD: 1.38, EUR: 0.92, GBP: 0.79},
      rowsUpserted: 3,
    });
    const repriceSpy = vi.spyOn(repricingMod, 'evaluateAllOrgsRepricingRules').mockResolvedValue({
      orgsEvaluated: 1,
      queuedTotal: 0,
      autoAppliedTotal: 0,
    });
    const syncedCategoryIds: number[] = [];
    const syncSpy = vi.spyOn(tcgcsvSyncMod, 'runTcgcsvSync').mockImplementation(async (opts) => {
      if (opts?.categoryIds?.[0]) syncedCategoryIds.push(opts.categoryIds[0]);
      return {
        dryRun: false,
        categoriesSynced: 1,
        groupsFetched: 10,
        emptyGroupsSkipped: 0,
        sealedProductsSkipped: 0,
        productsProcessed: 100,
        rowsPrepared: 100,
        rowsUpserted: 100,
        errors: [],
        elapsedMs: 5,
        categoryReports: [],
      };
    });

    try {
      const res = await executeHeavyTcgcsvSync({
        executionId: 'exec-heavy-1',
        name: 'sync-tcgcsv-heavy',
        scheduledAt: new Date('2026-12-30T03:00:00Z'),
      });
      expect(res.skipped).toBe(false);
      expect(syncedCategoryIds).toEqual([1, 2]);
      expect(fxSpy).not.toHaveBeenCalled();
      expect(repriceSpy).not.toHaveBeenCalled();
    } finally {
      syncSpy.mockRestore();
      fxSpy.mockRestore();
      repriceSpy.mockRestore();
    }
  });

  it('sync-tcgcsv-standard syncs the 14 remaining categories and runs FX sync + repricing evaluation', async () => {
    resetScheduleSyncStateForTest();
    const tcgcsvSyncMod = await import('@/src/lib/catalog/tcgcsvSync');
    const fxSyncMod = await import('@/src/lib/catalog/fxSync');
    const repricingMod = await import('@/server-api/repricing/evaluate');

    const fxSpy = vi.spyOn(fxSyncMod, 'syncDailyFxRates').mockResolvedValue({
      source: 'frankfurter',
      rates: {CAD: 1.38, EUR: 0.92, GBP: 0.79},
      rowsUpserted: 3,
    });
    const repriceSpy = vi.spyOn(repricingMod, 'evaluateAllOrgsRepricingRules').mockResolvedValue({
      orgsEvaluated: 1,
      queuedTotal: 2,
      autoAppliedTotal: 0,
    });
    const syncedCategoryIds: number[] = [];
    const syncSpy = vi.spyOn(tcgcsvSyncMod, 'runTcgcsvSync').mockImplementation(async (opts) => {
      if (opts?.categoryIds?.[0]) syncedCategoryIds.push(opts.categoryIds[0]);
      return {
        dryRun: false,
        categoriesSynced: 1,
        groupsFetched: 5,
        emptyGroupsSkipped: 0,
        sealedProductsSkipped: 0,
        productsProcessed: 20,
        rowsPrepared: 20,
        rowsUpserted: 20,
        errors: [],
        elapsedMs: 5,
        categoryReports: [],
      };
    });

    try {
      const res = await executeStandardTcgcsvSync({
        executionId: 'exec-standard-1',
        name: 'sync-tcgcsv-standard',
        scheduledAt: new Date('2026-12-30T03:15:00Z'),
      });
      expect(res.skipped).toBe(false);
      expect(syncedCategoryIds).toEqual([...STANDARD_TCGCSV_CATEGORY_IDS]);
      expect(syncedCategoryIds).toHaveLength(14);
      expect(fxSpy).toHaveBeenCalledTimes(1);
      expect(repriceSpy).toHaveBeenCalledTimes(1);
    } finally {
      syncSpy.mockRestore();
      fxSpy.mockRestore();
      repriceSpy.mockRestore();
    }
  });
});

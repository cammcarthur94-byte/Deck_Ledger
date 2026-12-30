import {createClient} from '@supabase/supabase-js';
import {
  buildCatalogRows,
  DEFAULT_TCGCSV_CATEGORY_IDS,
  resolveCategoryGame,
  type CardCatalogCacheRow,
  type TcgcsvCategory,
  type TcgcsvGroup,
  type TcgcsvPrice,
  type TcgcsvProduct,
} from './tcgcsvMapper';

export const TCGCSV_BASE_URL = 'https://tcgcsv.com/tcgplayer';
export const DEFAULT_GROUP_CONCURRENCY = 3;
export const DEFAULT_UPSERT_BATCH_SIZE = 1000;

export type TcgcsvFetchFn = typeof fetch;
export type CatalogUpsertBatchFn = (rows: CardCatalogCacheRow[]) => Promise<void>;

export interface TcgcsvCategorySyncReport {
  categoryId: number;
  game: string;
  groupsTotal: number;
  groupsFetched: number;
  emptyGroupsSkipped: number;
  sealedProductsSkipped: number;
  productsProcessed: number;
  rowsPrepared: number;
  rowsUpserted: number;
  errors: string[];
}

export interface TcgcsvSyncSummary {
  dryRun: boolean;
  categoriesSynced: number;
  groupsFetched: number;
  emptyGroupsSkipped: number;
  sealedProductsSkipped: number;
  productsProcessed: number;
  rowsPrepared: number;
  rowsUpserted: number;
  errors: string[];
  elapsedMs: number;
  categoryReports: TcgcsvCategorySyncReport[];
}

export interface RunTcgcsvSyncOptions {
  /** Category IDs to sync; defaults to Big 5 (Pokemon, MTG, Yu-Gi-Oh!, Lorcana, One Piece) */
  categoryIds?: number[];
  /** Optional cap on groups processed per category (for smoke tests) */
  limitGroups?: number;
  /** When true, fetches & builds rows without writing to Supabase */
  dryRun?: boolean;
  /** Polite group concurrency (default 3, clamped 1..4) */
  concurrency?: number;
  /** Upsert chunk size (default 500) */
  batchSize?: number;
  /** Retry attempts on transient network / 429 / 5xx errors (default 3) */
  maxRetries?: number;
  /** Base backoff delay in ms (default 400; set 0 in unit tests) */
  baseRetryDelayMs?: number;
  /** Optional custom fetch implementation (for unit tests) */
  fetchImpl?: TcgcsvFetchFn;
  /** Optional custom batch upsert handler (for unit tests) */
  upsertBatch?: CatalogUpsertBatchFn;
  /** Optional logger function */
  logger?: (message: string) => void;
}

function assertPositiveInt(value: number, label: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid ${label}: must be a positive integer.`);
  }
  return value;
}

function buildPinnedTcgcsvUrl(segments: Array<string | number>): string {
  const safePath = segments
    .map((seg) => {
      if (typeof seg === 'number') {
        return String(assertPositiveInt(seg, 'TCGCSV numeric segment'));
      }
      if (!/^[a-z]+$/.test(seg)) {
        throw new Error(`Invalid TCGCSV path segment: ${seg}`);
      }
      return seg;
    })
    .join('/');
  return `${TCGCSV_BASE_URL}/${safePath}`;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractResultsArray<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) {
    return payload as T[];
  }
  if (payload && typeof payload === 'object') {
    const rec = payload as {results?: unknown};
    if (Array.isArray(rec.results)) {
      return rec.results as T[];
    }
  }
  return [];
}

export async function fetchTcgcsvResults<T>(
  url: string,
  options?: {
    fetchImpl?: TcgcsvFetchFn;
    maxRetries?: number;
    baseRetryDelayMs?: number;
  },
): Promise<{notFound: boolean; results: T[]}> {
  if (!url.startsWith(`${TCGCSV_BASE_URL}/`)) {
    throw new Error('Blocked outbound fetch outside https://tcgcsv.com/tcgplayer/');
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const maxRetries = Math.max(0, options?.maxRetries ?? 3);
  const baseDelayMs = Math.max(0, options?.baseRetryDelayMs ?? 400);

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await fetchFn(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'DeckLedger-CatalogSync/1.0',
        },
        signal: AbortSignal.timeout(15_000),
      });

      // Empty groups on TCGCSV frequently return HTTP 404 — skip gracefully
      if (response.status === 404) {
        return {notFound: true, results: []};
      }

      if (response.status === 429 || response.status >= 500) {
        if (attempt < maxRetries) {
          const delay = baseDelayMs * Math.pow(2, attempt);
          await sleep(delay);
          continue;
        }
        throw new Error(`TCGCSV returned HTTP ${response.status} for ${url}`);
      }

      if (!response.ok) {
        throw new Error(`TCGCSV request failed with HTTP ${response.status} for ${url}`);
      }

      const json = (await response.json()) as unknown;
      return {notFound: false, results: extractResultsArray<T>(json)};
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        const delay = baseDelayMs * Math.pow(2, attempt);
        await sleep(delay);
        continue;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to fetch TCGCSV endpoint: ${url}`);
}

export function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

export async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) {
    return;
  }
  const limit = Math.max(1, Math.min(4, Math.floor(concurrency)));
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      await worker(items[idx], idx);
    }
  }

  const workers = Array.from({length: Math.min(limit, items.length)}, () => next());
  await Promise.all(workers);
}

function createSupabaseServiceUpserter(): CatalogUpsertBatchFn {
  const supabaseUrl =
    process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const serviceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      'SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) are required on the server to write card_catalog_cache (or run with --dry-run).',
    );
  }

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: {persistSession: false, autoRefreshToken: false},
    global: {
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          signal: init?.signal ?? AbortSignal.timeout(25_000),
        }),
    },
  });

  return async (rows: CardCatalogCacheRow[]) => {
    if (rows.length === 0) {
      return;
    }
    let lastMsg = '';
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const {error} = await client
        .from('card_catalog_cache')
        .upsert(rows as never, {onConflict: 'source,tcgplayer_product_id,finish'});

      if (!error) {
        return;
      }
      lastMsg = error.message;
      await sleep(300 * (attempt + 1));
    }
    throw new Error(`Supabase card_catalog_cache upsert failed: ${lastMsg}`);
  };
}

/**
 * Runs the full TCGCSV -> Supabase `card_catalog_cache` bulk sync across requested categories.
 */
export async function runTcgcsvSync(
  options: RunTcgcsvSyncOptions = {},
): Promise<TcgcsvSyncSummary> {
  const startMs = Date.now();
  const dryRun = Boolean(options.dryRun);
  const concurrency = Math.max(1, Math.min(4, options.concurrency ?? DEFAULT_GROUP_CONCURRENCY));
  const batchSize = Math.max(1, options.batchSize ?? DEFAULT_UPSERT_BATCH_SIZE);
  const maxRetries = options.maxRetries ?? 3;
  const baseRetryDelayMs = options.baseRetryDelayMs ?? 400;
  const fetchImpl = options.fetchImpl ?? fetch;
  const log = options.logger ?? (() => {});

  const requestedIds =
    options.categoryIds && options.categoryIds.length > 0
      ? Array.from(new Set(options.categoryIds.map((id) => assertPositiveInt(id, 'categoryId'))))
      : [...DEFAULT_TCGCSV_CATEGORY_IDS];

  const upsertBatch: CatalogUpsertBatchFn = dryRun
    ? async () => {}
    : (options.upsertBatch ?? createSupabaseServiceUpserter());

  const fetchOpts = {fetchImpl, maxRetries, baseRetryDelayMs};

  // 1. Fetch TCGCSV category catalog for displayName / name resolution
  let remoteCategories: TcgcsvCategory[] = [];
  try {
    const catRes = await fetchTcgcsvResults<TcgcsvCategory>(
      buildPinnedTcgcsvUrl(['categories']),
      fetchOpts,
    );
    remoteCategories = catRes.results;
  } catch (err) {
    log(
      `[tcgcsv] Warning: could not fetch /categories metadata (${err instanceof Error ? err.message : String(err)}); falling back to built-in game map.`,
    );
  }

  const remoteCategoryMap = new Map<number, TcgcsvCategory>();
  for (const cat of remoteCategories) {
    if (cat && typeof cat.categoryId === 'number') {
      remoteCategoryMap.set(cat.categoryId, cat);
    }
  }

  const categoryReports: TcgcsvCategorySyncReport[] = [];
  const globalErrors: string[] = [];

  for (const categoryId of requestedIds) {
    const remoteCat = remoteCategoryMap.get(categoryId);
    const game = resolveCategoryGame(
      remoteCat ?? {categoryId, name: undefined, displayName: undefined},
    );

    const report: TcgcsvCategorySyncReport = {
      categoryId,
      game,
      groupsTotal: 0,
      groupsFetched: 0,
      emptyGroupsSkipped: 0,
      sealedProductsSkipped: 0,
      productsProcessed: 0,
      rowsPrepared: 0,
      rowsUpserted: 0,
      errors: [],
    };

    log(`[tcgcsv] Fetching groups for ${game} (categoryId=${categoryId})...`);
    let groups: TcgcsvGroup[] = [];
    try {
      const groupsRes = await fetchTcgcsvResults<TcgcsvGroup>(
        buildPinnedTcgcsvUrl([categoryId, 'groups']),
        fetchOpts,
      );
      if (groupsRes.notFound) {
        log(`[tcgcsv] Category ${categoryId} (${game}) returned 404 for groups; skipping.`);
        categoryReports.push(report);
        continue;
      }
      groups = groupsRes.results;
    } catch (err) {
      const msg = `Category ${categoryId} (${game}) groups fetch failed: ${err instanceof Error ? err.message : String(err)}`;
      report.errors.push(msg);
      globalErrors.push(msg);
      categoryReports.push(report);
      continue;
    }

    report.groupsTotal = groups.length;
    const targetGroups =
      typeof options.limitGroups === 'number' && options.limitGroups > 0
        ? groups.slice(0, options.limitGroups)
        : groups;

    const nowIso = new Date().toISOString();

    await runWithConcurrency(targetGroups, concurrency, async (group) => {
      if (!group || !Number.isInteger(group.groupId) || group.groupId <= 0) {
        return;
      }

      const productsUrl = buildPinnedTcgcsvUrl([categoryId, group.groupId, 'products']);
      const pricesUrl = buildPinnedTcgcsvUrl([categoryId, group.groupId, 'prices']);

      try {
        const [productsRes, pricesRes] = await Promise.all([
          fetchTcgcsvResults<TcgcsvProduct>(productsUrl, fetchOpts),
          fetchTcgcsvResults<TcgcsvPrice>(pricesUrl, fetchOpts),
        ]);

        // Empty groups return HTTP 404 on products or prices — skip cleanly without failing the sync
        if (productsRes.notFound || pricesRes.notFound) {
          report.emptyGroupsSkipped += 1;
          log(
            `[tcgcsv] Skipping empty group (404): ${game} / ${group.name} (groupId=${group.groupId})`,
          );
          return;
        }

        report.groupsFetched += 1;

        const built = buildCatalogRows(game, group, productsRes.results, pricesRes.results, {
          categoryId,
          includeSealed: false,
          nowIso,
        });

        report.productsProcessed += built.cardsProcessed;
        report.sealedProductsSkipped += built.sealedSkipped;
        report.rowsPrepared += built.rows.length;

        if (!dryRun && built.rows.length > 0) {
          const chunks = chunkArray(built.rows, batchSize);
          for (const chunk of chunks) {
            await upsertBatch(chunk);
            report.rowsUpserted += chunk.length;
          }
        }
      } catch (err) {
        const msg = `${game} group ${group.groupId} (${group.name}): ${err instanceof Error ? err.message : String(err)}`;
        report.errors.push(msg);
        globalErrors.push(msg);
        log(`[tcgcsv] Error: ${msg}`);
      }
    });

    categoryReports.push(report);
    log(
      `[tcgcsv] Finished ${game}: ${report.groupsFetched}/${targetGroups.length} groups fetched, ${report.emptyGroupsSkipped} empty skipped, ${report.productsProcessed} cards (${report.sealedProductsSkipped} sealed skipped), ${dryRun ? `${report.rowsPrepared} rows (dry-run)` : `${report.rowsUpserted} rows upserted`}.`,
    );
  }

  return {
    dryRun,
    categoriesSynced: categoryReports.length,
    groupsFetched: categoryReports.reduce((sum, r) => sum + r.groupsFetched, 0),
    emptyGroupsSkipped: categoryReports.reduce((sum, r) => sum + r.emptyGroupsSkipped, 0),
    sealedProductsSkipped: categoryReports.reduce((sum, r) => sum + r.sealedProductsSkipped, 0),
    productsProcessed: categoryReports.reduce((sum, r) => sum + r.productsProcessed, 0),
    rowsPrepared: categoryReports.reduce((sum, r) => sum + r.rowsPrepared, 0),
    rowsUpserted: categoryReports.reduce((sum, r) => sum + r.rowsUpserted, 0),
    errors: globalErrors,
    elapsedMs: Math.max(0, Date.now() - startMs),
    categoryReports,
  };
}

export function formatSyncSummary(summary: TcgcsvSyncSummary): string {
  const seconds = (summary.elapsedMs / 1000).toFixed(2);
  const modeLabel = summary.dryRun ? 'DRY RUN (no DB writes)' : 'LIVE UPSERT';
  const lines = [
    '',
    `=== DeckLedger TCGCSV Sync Summary (${modeLabel}) ===`,
    `Categories synced:       ${summary.categoriesSynced}`,
    `Groups fetched:          ${summary.groupsFetched}`,
    `Empty 404 groups skipped:${summary.emptyGroupsSkipped}`,
    `Single cards processed:  ${summary.productsProcessed}`,
    `Sealed items skipped:    ${summary.sealedProductsSkipped}`,
    summary.dryRun
      ? `Price rows prepared:     ${summary.rowsPrepared}`
      : `Price rows upserted:     ${summary.rowsUpserted}`,
    `Errors:                  ${summary.errors.length}`,
    `Elapsed time:            ${seconds}s`,
  ];

  if (summary.errors.length > 0) {
    lines.push('Error details:');
    for (const err of summary.errors.slice(0, 10)) {
      lines.push(`  - ${err}`);
    }
    if (summary.errors.length > 10) {
      lines.push(`  ...and ${summary.errors.length - 10} more`);
    }
  }

  return lines.join('\n');
}

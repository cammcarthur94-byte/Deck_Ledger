import {handleSchedule} from '@vercel/schedules';
import {config as loadDotenv} from 'dotenv';
import {syncDailyFxRates} from '../../src/lib/catalog/fxSync';
import {runTcgcsvSync, type TcgcsvSyncSummary} from '../../src/lib/catalog/tcgcsvSync';
import {reportError} from '../../src/lib/observability/reportError';
import {evaluateAllOrgsRepricingRules} from '../repricing/evaluate';

if (
  (!process.env.SUPABASE_URL && !process.env.VITE_SUPABASE_URL) ||
  (!process.env.SUPABASE_SERVICE_ROLE_KEY && !process.env.SUPABASE_SECRET_KEY)
) {
  loadDotenv({path: '.env.local'});
  loadDotenv();
}

export const ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS = [
  1, 2, 3, 24, 62, 63, 68, 71, 74, 79, 80, 81, 85, 86, 89, 93,
] as const;

export const HEAVY_TCGCSV_CATEGORY_IDS = [1, 2] as const;

const HEAVY_CATEGORY_ID_SET = new Set<number>(HEAVY_TCGCSV_CATEGORY_IDS);

export const STANDARD_TCGCSV_CATEGORY_IDS: readonly number[] =
  ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS.filter((id) => !HEAVY_CATEGORY_ID_SET.has(id));

const completedExecutionIds = new Set<string>();
let activeRunPromise: Promise<TcgcsvSyncSummary> | null = null;

export function resetScheduleSyncStateForTest(): void {
  completedExecutionIds.clear();
  activeRunPromise = null;
}

export interface RunTcgcsvScheduleParams {
  executionId: string;
  name: string;
  scheduledAt: Date;
  categoryIds?: readonly number[];
  runPostSync?: boolean;
  timeBudgetMs?: number;
}

export async function runTcgcsvSchedule(
  params: RunTcgcsvScheduleParams,
): Promise<{skipped: boolean; reason?: string; summary?: TcgcsvSyncSummary; durationMs: number}> {
  const startedAt = Date.now();
  const categoryIds = params.categoryIds ?? ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS;
  const runPostSync = params.runPostSync ?? true;
  const timeBudgetMs = params.timeBudgetMs ?? 220_000;
  const logTag = params.name || 'sync-tcgcsv';

  if (completedExecutionIds.has(params.executionId)) {
    console.info('[DeckLedger:ScheduleSync] Skipping duplicate execution', {
      executionId: params.executionId,
      name: params.name,
    });
    return {skipped: true, reason: 'duplicate_execution_id', durationMs: 0};
  }

  if (activeRunPromise) {
    console.info('[DeckLedger:ScheduleSync] Skipping overlapping run', {
      executionId: params.executionId,
      name: params.name,
    });
    return {skipped: true, reason: 'overlap_in_progress', durationMs: 0};
  }

  const hasSupabaseUrl = Boolean(
    process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim(),
  );
  const hasServiceKey = Boolean(
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      process.env.SUPABASE_SECRET_KEY?.trim(),
  );
  console.info('[sync-tcgcsv] env check', {
    executionId: params.executionId,
    name: params.name,
    hasSupabaseUrl,
    hasServiceKey,
  });
  if (!hasSupabaseUrl || !hasServiceKey) {
    const envErr = new Error(
      '[sync-tcgcsv] env check failed: missing SUPABASE_URL/VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY/SUPABASE_SECRET_KEY',
    );
    console.error('[sync-tcgcsv] env check', {
      executionId: params.executionId,
      error: envErr.message,
    });
    throw envErr;
  }

  const runWork = async (): Promise<TcgcsvSyncSummary> => {
    const batchSize = 3;
    const summary: TcgcsvSyncSummary = {
      dryRun: false,
      categoriesSynced: 0,
      groupsFetched: 0,
      emptyGroupsSkipped: 0,
      sealedProductsSkipped: 0,
      productsProcessed: 0,
      rowsPrepared: 0,
      rowsUpserted: 0,
      errors: [],
      elapsedMs: 0,
      categoryReports: [],
    };

    const CATEGORY_TIME_BUDGET_MS = timeBudgetMs;

    for (let i = 0; i < categoryIds.length; i += batchSize) {
      if (Date.now() - startedAt >= CATEGORY_TIME_BUDGET_MS) {
        break;
      }
      const batch = categoryIds.slice(i, i + batchSize);
      for (const categoryId of batch) {
        if (Date.now() - startedAt >= CATEGORY_TIME_BUDGET_MS) {
          break;
        }
        const categoryStartMs = Date.now();
        try {
          const catSummary = await runTcgcsvSync({
            categoryIds: [categoryId],
            concurrency: 4,
            batchSize: 1000,
          });
          summary.categoriesSynced += catSummary.categoriesSynced;
          summary.groupsFetched += catSummary.groupsFetched;
          summary.emptyGroupsSkipped += catSummary.emptyGroupsSkipped;
          summary.sealedProductsSkipped += catSummary.sealedProductsSkipped;
          summary.productsProcessed += catSummary.productsProcessed;
          summary.rowsPrepared += catSummary.rowsPrepared;
          summary.rowsUpserted += catSummary.rowsUpserted;
          summary.errors.push(...catSummary.errors);
          summary.categoryReports.push(...catSummary.categoryReports);

          console.info(`[${logTag}] category ${categoryId}`, {
            executionId: params.executionId,
            categoryId,
            groupsFetched: catSummary.groupsFetched,
            rowsUpserted: catSummary.rowsUpserted,
            durationMs: Date.now() - categoryStartMs,
            errorCount: catSummary.errors.length,
          });
        } catch (catErr) {
          const msg = catErr instanceof Error ? catErr.message : String(catErr);
          const stage = /card_catalog_cache|supabase|postgres|pgrst/i.test(msg)
            ? `[${logTag}] db`
            : `[${logTag}] category ${categoryId}`;
          summary.errors.push(`Category ${categoryId}: ${msg}`);
          console.error(stage, {
            executionId: params.executionId,
            categoryId,
            durationMs: Date.now() - categoryStartMs,
            error: msg,
          });
          reportError(catErr, `api/schedules/${logTag}`, {
            executionId: params.executionId,
            name: params.name,
            categoryId,
          });
        }
      }
    }

    summary.elapsedMs = Date.now() - startedAt;

    if (runPostSync) {
      // Daily FX rates sync (USD -> CAD/EUR/GBP) right after catalog sync
      try {
        const fxRes = await syncDailyFxRates();
        console.info(`[${logTag}] fx`, {
          executionId: params.executionId,
          source: fxRes.source,
          rates: fxRes.rates,
          rowsUpserted: fxRes.rowsUpserted,
        });
      } catch (fxErr) {
        const fxMsg = fxErr instanceof Error ? fxErr.message : String(fxErr);
        summary.errors.push(`FX sync: ${fxMsg}`);
        console.error(`[${logTag}] fx`, {
          executionId: params.executionId,
          error: fxMsg,
        });
        reportError(fxErr, `api/schedules/${logTag}:fx`, {
          executionId: params.executionId,
          name: params.name,
        });
      }

      // Evaluate automatic repricing rules after catalog + FX sync finishes
      try {
        const repriceRes = await evaluateAllOrgsRepricingRules();
        if (repriceRes.orgsEvaluated > 0) {
          console.info(`[${logTag}] repricing`, {
            executionId: params.executionId,
            ...repriceRes,
          });
        }
      } catch (repriceErr) {
        const msg = repriceErr instanceof Error ? repriceErr.message : String(repriceErr);
        console.error(`[${logTag}] repricing`, {
          executionId: params.executionId,
          error: msg,
        });
      }
    }

    return summary;
  };

  activeRunPromise = runWork();
  try {
    const summary = await activeRunPromise;
    completedExecutionIds.add(params.executionId);
    const durationMs = Date.now() - startedAt;

    console.info('[DeckLedger:ScheduleSync] Completed', {
      executionId: params.executionId,
      name: params.name,
      scheduledAt: params.scheduledAt.toISOString(),
      categoriesSynced: summary.categoriesSynced,
      productsProcessed: summary.productsProcessed,
      rowsUpserted: summary.rowsUpserted,
      durationMs,
      errorCount: summary.errors.length,
    });

    return {skipped: false, summary, durationMs};
  } catch (err) {
    reportError(err, 'api/schedules/sync-tcgcsv', {
      executionId: params.executionId,
      name: params.name,
    });
    throw err;
  } finally {
    activeRunPromise = null;
  }
}

export async function executeScheduledTcgcsvSync(params: {
  executionId: string;
  name: string;
  scheduledAt: Date;
}): Promise<{skipped: boolean; reason?: string; summary?: TcgcsvSyncSummary; durationMs: number}> {
  return runTcgcsvSchedule({
    ...params,
    categoryIds: ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS,
    runPostSync: true,
    timeBudgetMs: 220_000,
  });
}

export const POST = handleSchedule(async (metadata) => {
  try {
    await executeScheduledTcgcsvSync({
      executionId: metadata.executionId,
      name: metadata.name,
      scheduledAt: metadata.scheduledAt,
    });
  } catch (err) {
    console.error('[sync-tcgcsv] fatal', {
      executionId: metadata?.executionId,
      name: metadata?.name,
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
    throw err;
  }
});

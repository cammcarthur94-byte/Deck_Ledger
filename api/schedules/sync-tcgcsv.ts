import {handleSchedule} from '@vercel/schedules';
import {config as loadDotenv} from 'dotenv';
import {runTcgcsvSync, type TcgcsvSyncSummary} from '../../src/lib/catalog/tcgcsvSync';
import {reportError} from '../../src/lib/observability/reportError';

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  loadDotenv({path: '.env.local'});
  loadDotenv();
}

export const ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS = [
  1, 2, 3, 62, 63, 68, 71, 79, 80, 81, 85, 86, 89, 93,
] as const;

const completedExecutionIds = new Set<string>();
let activeRunPromise: Promise<TcgcsvSyncSummary> | null = null;

export function resetScheduleSyncStateForTest(): void {
  completedExecutionIds.clear();
  activeRunPromise = null;
}

export async function executeScheduledTcgcsvSync(params: {
  executionId: string;
  name: string;
  scheduledAt: Date;
}): Promise<{skipped: boolean; reason?: string; summary?: TcgcsvSyncSummary; durationMs: number}> {
  const startedAt = Date.now();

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

    for (let i = 0; i < ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS.length; i += batchSize) {
      const batch = ACTIVE_SCHEDULE_TCGCSV_CATEGORY_IDS.slice(i, i + batchSize);
      const batchSummary = await runTcgcsvSync({
        categoryIds: [...batch],
        concurrency: 3,
      });
      summary.categoriesSynced += batchSummary.categoriesSynced;
      summary.groupsFetched += batchSummary.groupsFetched;
      summary.emptyGroupsSkipped += batchSummary.emptyGroupsSkipped;
      summary.sealedProductsSkipped += batchSummary.sealedProductsSkipped;
      summary.productsProcessed += batchSummary.productsProcessed;
      summary.rowsPrepared += batchSummary.rowsPrepared;
      summary.rowsUpserted += batchSummary.rowsUpserted;
      summary.errors.push(...batchSummary.errors);
      summary.categoryReports.push(...batchSummary.categoryReports);
    }

    summary.elapsedMs = Date.now() - startedAt;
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

export const POST = handleSchedule(async (metadata) => {
  await executeScheduledTcgcsvSync({
    executionId: metadata.executionId,
    name: metadata.name,
    scheduledAt: metadata.scheduledAt,
  });
});

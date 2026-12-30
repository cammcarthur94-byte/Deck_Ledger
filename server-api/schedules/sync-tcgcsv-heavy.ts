import {handleSchedule} from '@vercel/schedules';
import {HEAVY_TCGCSV_CATEGORY_IDS, runTcgcsvSchedule} from './sync-tcgcsv';

export async function executeHeavyTcgcsvSync(params: {
  executionId: string;
  name: string;
  scheduledAt: Date;
}) {
  return runTcgcsvSchedule({
    ...params,
    categoryIds: HEAVY_TCGCSV_CATEGORY_IDS,
    runPostSync: false,
    timeBudgetMs: 240_000,
  });
}

export const POST = handleSchedule(async (metadata) => {
  try {
    await executeHeavyTcgcsvSync({
      executionId: metadata.executionId,
      name: metadata.name,
      scheduledAt: metadata.scheduledAt,
    });
  } catch (err) {
    console.error('[sync-tcgcsv-heavy] fatal', {
      executionId: metadata?.executionId,
      name: metadata?.name,
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
    throw err;
  }
});

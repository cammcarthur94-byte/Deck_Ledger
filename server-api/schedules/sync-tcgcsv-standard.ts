import {handleSchedule} from '@vercel/schedules';
import {runTcgcsvSchedule, STANDARD_TCGCSV_CATEGORY_IDS} from './sync-tcgcsv';

export async function executeStandardTcgcsvSync(params: {
  executionId: string;
  name: string;
  scheduledAt: Date;
}) {
  return runTcgcsvSchedule({
    ...params,
    categoryIds: STANDARD_TCGCSV_CATEGORY_IDS,
    runPostSync: true,
    timeBudgetMs: 220_000,
  });
}

export const POST = handleSchedule(async (metadata) => {
  try {
    await executeStandardTcgcsvSync({
      executionId: metadata.executionId,
      name: metadata.name,
      scheduledAt: metadata.scheduledAt,
    });
  } catch (err) {
    console.error('[sync-tcgcsv-standard] fatal', {
      executionId: metadata?.executionId,
      name: metadata?.name,
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
    throw err;
  }
});

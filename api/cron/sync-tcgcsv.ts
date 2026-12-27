import {timingSafeEqual} from 'crypto';
import type {Request, Response} from 'express';
import {runTcgcsvSync} from '../../src/lib/catalog/tcgcsvSync';
import {reportError} from '../../src/lib/observability/reportError';

/**
 * Constant-time fail-closed verification for `Authorization: Bearer ${CRON_SECRET}`.
 * Always rejects if CRON_SECRET is missing/empty or does not match exactly.
 */
export function verifyCronAuthorization(
  authorizationHeader: string | undefined,
  cronSecret: string | undefined,
): boolean {
  const expectedSecret = (cronSecret ?? '').trim();
  if (!expectedSecret) {
    return false;
  }

  if (typeof authorizationHeader !== 'string') {
    return false;
  }

  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  const provided = match?.[1]?.trim() ?? '';
  if (!provided) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedSecret, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, providedBuf);
}

function parseOptionalPositiveInt(raw: unknown): number | null | 'invalid' {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  const str = Array.isArray(raw) ? String(raw[0] ?? '') : String(raw);
  if (!/^\d+$/.test(str.trim())) {
    return 'invalid';
  }
  const num = Number.parseInt(str.trim(), 10);
  if (!Number.isInteger(num) || num <= 0) {
    return 'invalid';
  }
  return num;
}

/**
 * Vercel Cron / serverless endpoint for syncing a single TCGCSV category per invocation.
 * Example: GET /api/cron/sync-tcgcsv?categoryId=3
 *
 * Protected strictly by `Authorization: Bearer ${CRON_SECRET}` (fails closed with HTTP 401).
 * For full multi-game daily sweeps without serverless timeout ceilings, prefer the GitHub Actions workflow.
 */
export default async function handler(req: Request, res: Response) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  if (!verifyCronAuthorization(req.headers.authorization, process.env.CRON_SECRET)) {
    res.status(401).json({error: 'Unauthorized'});
    return;
  }

  const query = (req.query ?? {}) as Record<string, unknown>;
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

  const rawCategoryId = query.categoryId ?? body.categoryId;
  const parsedCategoryId = parseOptionalPositiveInt(rawCategoryId);
  if (parsedCategoryId === 'invalid') {
    res.status(400).json({error: 'categoryId must be a positive integer (e.g., ?categoryId=3).'});
    return;
  }

  // Default to categoryId=3 (Pokémon) when omitted so single-game cron triggers stay bounded
  const categoryId = parsedCategoryId ?? 3;

  const rawLimitGroups = query.limitGroups ?? body.limitGroups;
  const parsedLimitGroups = parseOptionalPositiveInt(rawLimitGroups);
  if (parsedLimitGroups === 'invalid') {
    res.status(400).json({error: 'limitGroups must be a positive integer.'});
    return;
  }

  const rawDryRun = query.dryRun ?? body.dryRun;
  const dryRun =
    rawDryRun === true || rawDryRun === 'true' || rawDryRun === '1';

  try {
    const summary = await runTcgcsvSync({
      categoryIds: [categoryId],
      limitGroups: parsedLimitGroups ?? undefined,
      dryRun,
      concurrency: 3,
    });

    console.info('[DeckLedger:TcgcsvSync]', {
      timestamp: new Date().toISOString(),
      categoryId,
      groupsFetched: summary.groupsFetched,
      rowsUpserted: summary.rowsUpserted,
      errorCount: summary.errors.length,
    });

    res.status(200).json({
      ok: summary.errors.length === 0 || summary.groupsFetched > 0,
      categoryId,
      summary,
    });
  } catch (err) {
    reportError(err, 'api/cron/sync-tcgcsv', {categoryId});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'TCGCSV catalog sync failed.',
    });
  }
}

import {fetchWithAuth} from '@/src/lib/supabaseClient';

export interface MarketplaceSyncWorkerResult {
  ok: boolean;
  mode?: string;
  processed: number;
  succeeded: number;
  retrying: number;
  deadLettered: number;
}

export interface MarketplaceSyncOutcomeSummary {
  tone: 'success' | 'warning' | 'error';
  remaining: number;
  failed: number;
  message: string | null;
}

export async function triggerMarketplaceSyncWorker(
  orgId: string,
): Promise<MarketplaceSyncWorkerResult> {
  const response = await fetchWithAuth('/api/marketplaces/sync-worker', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({orgId}),
  });

  let data: Record<string, unknown> = {};
  try {
    const parsed = await response.json();
    if (parsed && typeof parsed === 'object') {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    // Non-JSON error pages still fall through to the HTTP status check below.
  }

  if (!response.ok) {
    const error =
      typeof data.error === 'string' && data.error.trim()
        ? data.error.trim()
        : `Marketplace sync worker failed (HTTP ${response.status}).`;
    throw new Error(error);
  }
  if (data.ok === false) {
    const error =
      typeof data.error === 'string' && data.error.trim()
        ? data.error.trim()
        : 'Marketplace sync worker failed.';
    throw new Error(error);
  }

  const num = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;

  return {
    ok: true,
    mode: typeof data.mode === 'string' ? data.mode : undefined,
    processed: num(data.processed),
    succeeded: num(data.succeeded),
    retrying: num(data.retrying),
    deadLettered: num(data.deadLettered),
  };
}

export function summarizeMarketplaceSyncOutcome(
  result: MarketplaceSyncWorkerResult,
  publishedJobCount: number,
): MarketplaceSyncOutcomeSummary {
  const failed = result.deadLettered;
  if (failed > 0) {
    return {
      tone: 'error',
      remaining: Math.max(failed, publishedJobCount - result.succeeded),
      failed,
      message: `${failed} marketplace sync job${failed === 1 ? '' : 's'} failed. Open Listings > Sync Queue for details.`,
    };
  }
  const remaining = Math.max(result.retrying, publishedJobCount - result.succeeded);
  if (remaining > 0) {
    return {
      tone: 'warning',
      remaining,
      failed: 0,
      message: `${remaining} listing${remaining === 1 ? '' : 's'} still pending or retrying sync.`,
    };
  }
  return {tone: 'success', remaining: 0, failed: 0, message: null};
}

import type {MarketplaceAdapter} from '@/src/lib/marketplaces/types';
import type {
  MarketplaceConnectionSafe,
  MarketplaceListing,
  MarketplaceSyncQueueItem,
} from '@/src/types/domain';

export const BACKOFF_MINUTES = [1, 5, 15, 60, 240] as const;

export interface SyncRetryTransition {
  status: 'retrying' | 'dead_letter';
  attempts: number;
  nextAttemptAt: string;
  lastError: string;
}

export function computeNextSyncRetry(
  currentAttempts: number,
  maxAttempts = 5,
  errorMessage: string,
  now: Date = new Date(),
  retryAfterSeconds?: number,
): SyncRetryTransition {
  const nextAttempts = currentAttempts + 1;
  if (nextAttempts >= maxAttempts) {
    return {
      status: 'dead_letter',
      attempts: nextAttempts,
      nextAttemptAt: now.toISOString(),
      lastError: errorMessage,
    };
  }
  const defaultDelayMinutes = BACKOFF_MINUTES[Math.min(nextAttempts - 1, BACKOFF_MINUTES.length - 1)];
  const delayMs =
    typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? Math.ceil(retryAfterSeconds) * 1000
      : defaultDelayMinutes * 60 * 1000;
  const delayLabel =
    typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? `${Math.ceil(retryAfterSeconds)}s`
      : `${defaultDelayMinutes}m`;
  const nextTime = new Date(now.getTime() + delayMs);
  return {
    status: 'retrying',
    attempts: nextAttempts,
    nextAttemptAt: nextTime.toISOString(),
    lastError: `${errorMessage} (retry #${nextAttempts} in ${delayLabel})`,
  };
}

export async function processSyncQueueItem(
  job: MarketplaceSyncQueueItem,
  adapter: MarketplaceAdapter,
  now: Date = new Date(),
): Promise<MarketplaceSyncQueueItem> {
  const nowIso = now.toISOString();
  try {
    const sku = String(job.payload.sku ?? '');
    const externalListingId = job.payload.externalListingId
      ? String(job.payload.externalListingId)
      : undefined;

    if (job.operation === 'publish_listing') {
      await adapter.createListing({
        listingId: job.listing_id ?? undefined,
        inventoryItemId: String(job.payload.inventoryItemId ?? ''),
        sku,
        title: String(job.payload.title ?? sku),
        description: String(job.payload.description ?? ''),
        price: Number(job.payload.price ?? 0),
        quantity: Number(job.payload.quantity ?? 0),
        condition: String(job.payload.condition ?? 'NM'),
        tags: Array.isArray(job.payload.tags) ? (job.payload.tags as string[]) : undefined,
        categoryConfig: (job.payload.categoryConfig as Record<string, unknown>) ?? undefined,
        shippingConfig: (job.payload.shippingConfig as Record<string, unknown>) ?? undefined,
        platformAttributes: (job.payload.platformAttributes as Record<string, unknown>) ?? undefined,
      });
    } else if (job.operation === 'update_price') {
      await adapter.updatePrice({
        externalListingId: externalListingId || sku,
        sku,
        price: Number(job.payload.price ?? 0),
      });
    } else if (job.operation === 'end_listing') {
      await adapter.endListing({
        externalListingId: externalListingId || sku,
        sku,
      });
    } else {
      await adapter.syncQuantity({
        externalListingId: externalListingId ?? null,
        sku,
        quantity: Number(job.payload.targetQuantity ?? job.payload.quantity ?? 0),
      });
    }

    return {
      ...job,
      status: 'succeeded',
      attempts: job.attempts + 1,
      last_error: null,
      updated_at: nowIso,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Marketplace sync failed';
    const retryAfterSeconds =
      err && typeof err === 'object' && 'retryAfterSeconds' in err
        ? Number((err as {retryAfterSeconds?: unknown}).retryAfterSeconds)
        : undefined;
    const transition = computeNextSyncRetry(
      job.attempts,
      job.max_attempts || 5,
      msg,
      now,
      Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
    );
    return {
      ...job,
      status: transition.status,
      attempts: transition.attempts,
      next_attempt_at: transition.nextAttemptAt,
      last_error: transition.lastError,
      updated_at: nowIso,
    };
  }
}

export function buildCrossChannelSyncJobs(params: {
  orgId: string;
  inventoryItemId: string;
  sku: string;
  newQuantity: number;
  connections: MarketplaceConnectionSafe[];
  listings: MarketplaceListing[];
  excludePlatform?: string;
}): MarketplaceSyncQueueItem[] {
  const now = new Date().toISOString();
  const connectedPlatforms = new Set(
    params.connections
      .filter((c) => c.status === 'connected')
      .map((c) => c.platform),
  );

  return params.listings
    .filter(
      (lst) =>
        lst.inventory_item_id === params.inventoryItemId &&
        lst.platform !== params.excludePlatform &&
        connectedPlatforms.has(lst.platform),
    )
    .map((lst) => ({
      id: crypto.randomUUID(),
      org_id: params.orgId,
      connection_id: lst.connection_id,
      listing_id: lst.id,
      platform: lst.platform,
      operation: params.newQuantity <= 0 ? 'end_listing' : 'sync_quantity',
      payload: {
        inventoryItemId: params.inventoryItemId,
        sku: params.sku,
        externalListingId: lst.external_listing_id,
        targetQuantity: Math.max(0, params.newQuantity),
      },
      status: 'queued',
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: now,
      last_error: null,
      created_at: now,
      updated_at: now,
    }));
}

/**
 * Interleaves jobs round-robin by platform and runs them with bounded concurrency
 * (`Promise.allSettled`) so a slow or failing channel cannot stall other channels.
 */
export async function runSyncJobsWithBoundedConcurrency<TResult>(
  jobs: ReadonlyArray<MarketplaceSyncQueueItem>,
  worker: (job: MarketplaceSyncQueueItem) => Promise<TResult>,
  maxConcurrency: number = 5,
): Promise<Array<PromiseSettledResult<TResult>>> {
  if (jobs.length === 0) return [];

  const byPlatform = new Map<string, MarketplaceSyncQueueItem[]>();
  for (const job of jobs) {
    const bucket = byPlatform.get(job.platform) ?? [];
    bucket.push(job);
    byPlatform.set(job.platform, bucket);
  }

  const interleaved: MarketplaceSyncQueueItem[] = [];
  const queues = Array.from(byPlatform.values());
  let remaining = true;
  while (remaining) {
    remaining = false;
    for (const q of queues) {
      const next = q.shift();
      if (next) {
        interleaved.push(next);
        if (q.length > 0) remaining = true;
      }
    }
  }

  const results: Array<PromiseSettledResult<TResult>> = [];
  const batchSize = Math.max(1, Math.floor(maxConcurrency));
  for (let i = 0; i < interleaved.length; i += batchSize) {
    const slice = interleaved.slice(i, i + batchSize);
    const settled = await Promise.allSettled(slice.map((job) => worker(job)));
    results.push(...settled);
  }
  return results;
}

import type {Request, Response} from 'express';
import {verifyCronAuthorization} from '../cron/sync-tcgcsv';
import {
  resolveMarketplaceAdapter,
  type ServerConnectionRecord,
} from '../../src/lib/marketplaces/factory';
import {
  authorizeOrgAdminRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import {
  computeNextSyncRetry,
  persistListingPublishUpdate,
  processSyncQueueItem,
  runSyncJobsWithBoundedConcurrency,
} from '../../src/lib/marketplaces/syncQueue';
import type {MarketplaceSyncQueueItem} from '../../src/types/domain';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as {
    orgId?: string;
    retryJobId?: string;
  };
  const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
  const retryJobId = typeof body.retryJobId === 'string' ? body.retryJobId.trim() : '';

  const authHeader = req.headers.authorization;
  const isCronAuthorized = verifyCronAuthorization(authHeader, process.env.CRON_SECRET);

  const supabase = getServiceSupabase();

  // Demo mode fallback
  if (!supabase) {
    res.status(200).json({
      ok: true,
      mode: 'simulated',
      processed: retryJobId ? 1 : 0,
      succeeded: retryJobId ? 1 : 0,
      retrying: 0,
      deadLettered: 0,
      retryJobId: retryJobId || null,
    });
    return;
  }

  if (!isCronAuthorized) {
    if (!orgId) {
      res.status(401).json({error: 'Missing CRON_SECRET or orgId + admin Bearer token.'});
      return;
    }
    const auth = await authorizeOrgAdminRequest({
      supabase,
      authHeader,
      orgId,
    });
    if (!auth.ok) {
      res.status(auth.status).json({error: auth.error});
      return;
    }
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const workerId = `worker-${crypto.randomUUID().slice(0, 8)}`;

  // If user requested explicit manual retry of a dead_letter or retrying job, reset it first
  if (retryJobId && orgId) {
    await supabase
      .from('marketplace_sync_queue')
      .update({
        status: 'queued',
        attempts: 0,
        next_attempt_at: nowIso,
        last_error: null,
      })
      .eq('id', retryJobId)
      .eq('org_id', orgId);
  }

  let jobs: MarketplaceSyncQueueItem[] = [];
  const claimRes = await supabase.rpc('claim_marketplace_sync_jobs', {
    p_limit: 25,
    p_worker_id: workerId,
    p_org_id: orgId || null,
  });

  if (!claimRes.error && Array.isArray(claimRes.data)) {
    jobs = claimRes.data as MarketplaceSyncQueueItem[];
  } else {
    // Fallback if migration has not been applied yet
    let query = supabase
      .from('marketplace_sync_queue')
      .select('*')
      .in('status', ['queued', 'retrying'])
      .lte('next_attempt_at', nowIso)
      .order('created_at', {ascending: true})
      .limit(25);

    if (orgId) {
      query = query.eq('org_id', orgId);
    }

    const {data: jobsData, error: jobsErr} = await query;
    if (jobsErr) {
      res.status(500).json({error: jobsErr.message});
      return;
    }
    jobs = (jobsData ?? []) as MarketplaceSyncQueueItem[];
  }

  if (jobs.length === 0) {
    res.status(200).json({ok: true, processed: 0, succeeded: 0, retrying: 0, deadLettered: 0});
    return;
  }

  const orgIds = Array.from(new Set(jobs.map((j) => j.org_id)));
  let {data: connRows, error: connErr} = await supabase
    .from('marketplace_connections')
    .select(
      'id, org_id, platform, account_label, external_store_id, status, mode, encrypted_access_token, encrypted_refresh_token, encrypted_webhook_secret, token_expires_at, settings',
    )
    .in('org_id', orgIds);

  if (connErr && /settings/i.test(connErr.message)) {
    const fallbackRes = await supabase
      .from('marketplace_connections')
      .select(
        'id, org_id, platform, account_label, external_store_id, status, mode, encrypted_access_token, encrypted_refresh_token, encrypted_webhook_secret, token_expires_at',
      )
      .in('org_id', orgIds);
    connRows = fallbackRes.data as typeof connRows;
  }

  const connections = (connRows ?? []) as ServerConnectionRecord[];

  const resolvePublishImageUrl = async (
    inventoryItemId: string,
    fallback?: unknown,
  ): Promise<string | undefined> => {
    const fallbackUrl = typeof fallback === 'string' ? fallback.trim() : '';
    const {data: item} = inventoryItemId
      ? await supabase.from('inventory_items').select('image_url').eq('id', inventoryItemId).maybeSingle()
      : {data: null};
    const raw = typeof item?.image_url === 'string' ? item.image_url.trim() : '';
    const candidate = raw || fallbackUrl;
    if (!candidate) return undefined;
    const signMarker = '/storage/v1/object/sign/card-photos/';
    const publicMarker = '/storage/v1/object/public/card-photos/';
    const signIndex = candidate.indexOf(signMarker);
    const publicIndex = candidate.indexOf(publicMarker);
    const marker = signIndex >= 0 ? signMarker : publicMarker;
    const markerIndex = signIndex >= 0 ? signIndex : publicIndex;
    if (markerIndex >= 0) {
      const storagePath = decodeURIComponent(candidate.slice(markerIndex + marker.length).split('?')[0]);
      const {data: signed} = await supabase.storage
        .from('card-photos')
        .createSignedUrl(storagePath, 3600);
      if (signed?.signedUrl) return signed.signedUrl;
    }
    return candidate;
  };

  let succeeded = 0;
  let retrying = 0;
  let deadLettered = 0;

  await runSyncJobsWithBoundedConcurrency(
    jobs,
    async (job) => {
      const conn =
        connections.find((c) => c.org_id === job.org_id && c.platform === job.platform) ?? null;
      let adapter;
      try {
        ({adapter} = resolveMarketplaceAdapter(conn));
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Unable to resolve marketplace credentials';
        const transition = computeNextSyncRetry(
          job.attempts,
          job.max_attempts || 5,
          msg,
          new Date(),
        );
        if (job.operation === 'publish_listing' && job.listing_id) {
          await persistListingPublishUpdate(supabase, job.org_id, {
            id: job.listing_id,
            status: 'failed',
            last_error: transition.lastError,
            updated_at: new Date().toISOString(),
          });
        }
        await supabase
          .from('marketplace_sync_queue')
          .update({
            status: transition.status,
            attempts: transition.attempts,
            next_attempt_at: transition.nextAttemptAt,
            last_error: transition.lastError,
          })
          .eq('id', job.id);
        if (transition.status === 'dead_letter') {
          deadLettered += 1;
        } else {
          retrying += 1;
        }
        return job;
      }
      let jobForProcess = job;
      if (job.operation === 'publish_listing') {
        const imageUrl = await resolvePublishImageUrl(
          String(job.payload.inventoryItemId ?? ''),
          job.payload.imageUrl,
        );
        if (imageUrl) jobForProcess = {...job, payload: {...job.payload, imageUrl}};
      }
      const updated = await processSyncQueueItem(jobForProcess, adapter, new Date());

      if (updated.listingUpdate) {
        await persistListingPublishUpdate(supabase, job.org_id, updated.listingUpdate);
      }

      await supabase
        .from('marketplace_sync_queue')
        .update({
          status: updated.status,
          attempts: updated.attempts,
          next_attempt_at: updated.next_attempt_at,
          last_error: updated.last_error,
        })
        .eq('id', job.id);

      if (updated.status === 'succeeded') {
        succeeded += 1;
      } else if (updated.status === 'dead_letter') {
        deadLettered += 1;
      } else {
        retrying += 1;
      }
      return updated;
    },
    5,
  );

  res.status(200).json({
    ok: true,
    processed: jobs.length,
    succeeded,
    retrying,
    deadLettered,
  });
}

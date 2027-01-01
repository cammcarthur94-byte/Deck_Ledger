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
import {
  pickPublishImageCandidate,
  resolveListingImageUrl,
  type ListingImageCandidateItem,
  type ListingImageOrgSettings,
} from '../../src/lib/images/listingImageResolver';
import type {MarketplaceSyncQueueItem} from '../../src/types/domain';

const SIGNED_STORAGE_PATH_RE = /^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/i;

export interface ParsedSupabaseSignedUrl {
  bucket: string;
  objectPath: string;
}

function getProjectSupabaseHost(): string | null {
  const raw = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  if (!raw) return null;
  try {
    return new URL(raw).host.toLowerCase();
  } catch {
    return null;
  }
}

export function parseSupabaseSignedStorageUrl(
  rawUrl: string,
  projectHost: string | null = getProjectSupabaseHost(),
): ParsedSupabaseSignedUrl | null {
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (projectHost && parsed.host.toLowerCase() !== projectHost) {
    return null;
  }
  const match = parsed.pathname.match(SIGNED_STORAGE_PATH_RE);
  if (!match?.[1] || !match[2]) return null;
  let objectPath = match[2];
  try {
    objectPath = decodeURIComponent(match[2]);
  } catch {
    objectPath = match[2];
  }
  if (!objectPath.trim()) return null;
  return {bucket: match[1], objectPath};
}

type StorageSigner = {
  storage: {
    from: (bucket: string) => {
      createSignedUrl: (
        path: string,
        expiresIn: number,
      ) => Promise<{
        data?: {signedUrl?: string | null} | null;
        error?: {message?: string} | null;
      }>;
    };
  };
};

export async function reSignSupabaseStorageImageUrl(
  supabase: StorageSigner,
  rawUrl: string,
  expiresInSeconds = 3600,
  projectHost: string | null = getProjectSupabaseHost(),
): Promise<string | null> {
  const parsed = parseSupabaseSignedStorageUrl(rawUrl, projectHost);
  if (!parsed) return null;
  try {
    const {data, error} = await supabase.storage
      .from(parsed.bucket)
      .createSignedUrl(parsed.objectPath, expiresInSeconds);
    if (error || !data?.signedUrl) {
      console.warn(
        `[sync-worker] Could not re-sign storage URL (${parsed.bucket}/${parsed.objectPath}): ${error?.message ?? 'no signed URL returned'}`,
      );
      return null;
    }
    if (/^https?:\/\//i.test(data.signedUrl)) return data.signedUrl;
    const origin = new URL(rawUrl.trim()).origin;
    return `${origin}${data.signedUrl.startsWith('/') ? '' : '/'}${data.signedUrl}`;
  } catch (err) {
    console.warn(
      `[sync-worker] Could not re-sign storage URL (${parsed.bucket}/${parsed.objectPath}): ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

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

  // Release stale processing jobs back to queued so a crashed worker cannot block them forever.
  const staleClaimBefore = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
  try {
    let staleQuery = supabase
      .from('marketplace_sync_queue')
      .update({
        status: 'queued',
        claimed_by: null,
        claimed_at: null,
        next_attempt_at: nowIso,
        updated_at: nowIso,
      })
      .eq('status', 'processing')
      .lt('claimed_at', staleClaimBefore);
    if (orgId) {
      staleQuery = staleQuery.eq('org_id', orgId);
    }
    const {error: staleErr} = await staleQuery;
    if (staleErr) {
      console.warn(`[sync-worker] Stale job recovery failed: ${staleErr.message}`);
    }
  } catch (err) {
    console.warn(
      `[sync-worker] Stale job recovery failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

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
    if (claimRes.error) {
      console.warn(`[sync-worker] Claim RPC failed, using fallback query: ${claimRes.error.message}`);
    }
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
    if (jobs.length > 0) {
      // Mark fallback-claimed rows as processing so another worker does not pick them up.
      const {error: claimErr} = await supabase
        .from('marketplace_sync_queue')
        .update({
          status: 'processing',
          claimed_by: workerId,
          claimed_at: nowIso,
          updated_at: nowIso,
        })
        .in(
          'id',
          jobs.map((j) => j.id),
        );
      if (claimErr) {
        console.warn(`[sync-worker] Could not mark fallback jobs as processing: ${claimErr.message}`);
      }
    }
  }

  if (jobs.length === 0) {
    res.status(200).json({ok: true, processed: 0, succeeded: 0, retrying: 0, deadLettered: 0});
    return;
  }

  const orgIds = Array.from(new Set(jobs.map((j) => j.org_id)));
  const orgSettingsByOrg = new Map<string, ListingImageOrgSettings>();
  const {data: orgRows, error: orgErr} = await supabase
    .from('organizations')
    .select('id, settings')
    .in('id', orgIds);
  if (!orgErr && Array.isArray(orgRows)) {
    for (const row of orgRows as Array<{id?: string; settings?: ListingImageOrgSettings | null}>) {
      if (row.id && row.settings && typeof row.settings === 'object') {
        orgSettingsByOrg.set(row.id, row.settings);
      }
    }
  }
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
    orgId: string,
    fallback?: unknown,
    preferFallback = false,
  ): Promise<string | undefined> => {
    const fallbackRaw = typeof fallback === 'string' ? fallback.trim() : '';
    const fallbackUrl = /^https:\/\//i.test(fallbackRaw) && !/^data:/i.test(fallbackRaw)
      ? fallbackRaw
      : '';

    const itemColumns =
      'listing_image_source, scan_image_url, catalog_image_url, watermarked_image_url, image_url, list_price, market_price';
    let itemQuery = inventoryItemId
      ? supabase.from('inventory_items').select(itemColumns).eq('id', inventoryItemId).maybeSingle()
      : Promise.resolve({data: null, error: null});
    let itemRes = await itemQuery;
    if (itemRes.error && /listing_image_source|scan_image_url|catalog_image_url|watermarked_image_url/i.test(itemRes.error.message)) {
      itemQuery = inventoryItemId
        ? supabase
            .from('inventory_items')
            .select('image_url, list_price, market_price')
            .eq('id', inventoryItemId)
            .maybeSingle()
        : Promise.resolve({data: null, error: null});
      itemRes = await itemQuery;
    }

    const item = (itemRes.data ?? null) as ListingImageCandidateItem | null;
    const resolved = resolveListingImageUrl(item, orgSettingsByOrg.get(orgId));
    // A Wizard Step 3 photo-source override is explicit merchant intent and takes
    // precedence over re-resolving the persisted listing_image_source.
    const candidate = pickPublishImageCandidate(resolved, fallbackUrl, preferFallback);
    if (!candidate) return undefined;

    // Signed Supabase Storage URLs expire after 1 hour. Mint a fresh URL right before
    // publish so Shopify/eBay can fetch the image.
    if (parseSupabaseSignedStorageUrl(candidate)) {
      const fresh = await reSignSupabaseStorageImageUrl(supabase, candidate, 3600);
      if (fresh) return fresh;
      const catalogRaw =
        typeof item?.catalog_image_url === 'string' ? item.catalog_image_url.trim() : '';
      if (/^https:\/\//i.test(catalogRaw) && !/^data:/i.test(catalogRaw) && catalogRaw !== candidate) {
        console.warn('[sync-worker] Falling back to catalog_image_url after re-sign failure.');
        return catalogRaw;
      }
      console.warn('[sync-worker] Dropping expired storage image URL with no catalog fallback.');
      return undefined;
    }

    const publicMarker = '/storage/v1/object/public/card-photos/';
    if (candidate.indexOf(publicMarker) >= 0) {
      const rawBase = (process.env.APP_URL || process.env.VITE_APP_URL || 'https://deckledger.vercel.app').trim();
      const base = rawBase.endsWith('/') ? rawBase.slice(0, -1) : rawBase;
      return `${base}/api/listing-image/${encodeURIComponent(inventoryItemId)}`;
    }
    return candidate;
  };

  const resolvePublishItemAttributes = async (
    inventoryItemId: string,
  ): Promise<Record<string, unknown> | undefined> => {
    if (!inventoryItemId) return undefined;
    try {
      const res = await supabase
        .from('inventory_items')
        .select(
          'title, card_name, set_name, card_number, collector_number, category, condition, finish, rarity, grading_company, grade_value, sku, item_type, lot_card_count, lot_config',
        )
        .eq('id', inventoryItemId)
        .maybeSingle();
      const row = res.data as Record<string, unknown> | null;
      if (!row) return undefined;
      return {
        title: row.title ?? null,
        cardName: row.card_name ?? row.title ?? null,
        setName: row.set_name ?? null,
        cardNumber: row.collector_number ?? row.card_number ?? null,
        sku: row.sku ?? null,
        game: row.category ?? null,
        category: row.category ?? null,
        condition: row.condition ?? null,
        finish: row.finish ?? null,
        rarity: row.rarity ?? null,
        gradingCompany: row.grading_company ?? null,
        gradeValue: row.grade_value ?? null,
        itemType: row.item_type === 'lot' ? 'lot' : 'single',
        lotCardCount:
          typeof row.lot_card_count === 'number' && Number.isFinite(row.lot_card_count)
            ? row.lot_card_count
            : null,
        lotConfig:
          row.lot_config && typeof row.lot_config === 'object'
            ? (row.lot_config as Record<string, unknown>)
            : null,
      };
    } catch {
      return undefined;
    }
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
          job.org_id,
          job.payload.imageUrl,
          Boolean(job.payload.imageSourceOverride || job.payload.explicitImageUrl),
        );
        if (imageUrl) jobForProcess = {...job, payload: {...job.payload, imageUrl}};
        const itemAttributes = await resolvePublishItemAttributes(
          String(job.payload.inventoryItemId ?? ''),
        );
        if (itemAttributes) {
          jobForProcess = {...jobForProcess, payload: {...jobForProcess.payload, itemAttributes}};
        }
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

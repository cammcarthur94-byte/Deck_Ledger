import type {Request, Response} from 'express';
import {
  resolveMarketplaceAdapter,
  type ServerConnectionRecord,
} from '../../src/lib/marketplaces/factory';
import {
  authorizeOrgAdminRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import type {MarketplaceConnectionHealth, MarketplacePlatform} from '../../src/types/domain';

const ALL_PLATFORMS: MarketplacePlatform[] = [
  'ebay',
  'shopify',
  'wix',
  'square',
  'mana_pool',
  'woocommerce',
  'tcgplayer',
  'cardmarket',
];

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as {
    orgId?: string;
    platform?: MarketplacePlatform;
    connections?: Array<{
      id: string;
      org_id: string;
      platform: MarketplacePlatform;
      account_label: string;
      external_store_id: string | null;
      status: 'connected' | 'disconnected' | 'error' | 'syncing';
      mode: 'live' | 'simulated';
    }>;
  };

  const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
  const targetPlatforms = body.platform ? [body.platform] : ALL_PLATFORMS;
  const supabase = getServiceSupabase();

  // Offline / Demo fallback verification
  if (!supabase) {
    const now = new Date().toISOString();
    const hasEncryptionKey = Boolean(process.env.MARKETPLACE_ENCRYPTION_KEY?.trim());
    const results: MarketplaceConnectionHealth[] = targetPlatforms.map((platform) => {
      const clientConn = body.connections?.find((c) => c.platform === platform);
      if (clientConn?.mode === 'live') {
        return {
          platform,
          badge: hasEncryptionKey ? 'Missing Key' : 'Missing Key',
          mode: 'live',
          message: hasEncryptionKey
            ? `Live mode enabled for ${platform}, awaiting encrypted OAuth credential.`
            : 'MARKETPLACE_ENCRYPTION_KEY missing on server; falling back to Simulated.',
          checkedAt: now,
        };
      }
      return {
        platform,
        badge: 'Simulated',
        mode: 'simulated',
        message: `${platform} verified in Simulated sandbox mode.`,
        checkedAt: now,
      };
    });
    res.status(200).json({results});
    return;
  }

  if (!orgId) {
    res.status(400).json({error: 'orgId is required.'});
    return;
  }

  const auth = await authorizeOrgAdminRequest({
    supabase,
    authHeader: req.headers.authorization,
    orgId,
  });
  if (!auth.ok) {
    res.status(auth.status).json({error: auth.error});
    return;
  }

  const {data: connRows, error: connErr} = await supabase
    .from('marketplace_connections')
    .select(
      'id, org_id, platform, account_label, external_store_id, status, mode, encrypted_access_token, encrypted_refresh_token, encrypted_webhook_secret, token_expires_at',
    )
    .eq('org_id', orgId);

  if (connErr) {
    res.status(500).json({error: connErr.message});
    return;
  }

  const rows = (connRows ?? []) as ServerConnectionRecord[];
  const results: MarketplaceConnectionHealth[] = [];

  for (const platform of targetPlatforms) {
    const row = rows.find((r) => r.platform === platform) ?? null;
    let resolution: ReturnType<typeof resolveMarketplaceAdapter>;
    try {
      resolution = resolveMarketplaceAdapter(row);
    } catch (err) {
      results.push({
        platform,
        badge: 'Auth Error',
        mode: row?.mode ?? 'live',
        message: err instanceof Error ? err.message : 'Unable to resolve marketplace credentials.',
        checkedAt: new Date().toISOString(),
      });
      continue;
    }

    if (!resolution.isLiveReady) {
      results.push({
        platform,
        badge: resolution.badge,
        mode: row?.mode ?? 'simulated',
        message: resolution.reason,
        checkedAt: new Date().toISOString(),
      });
      continue;
    }

    const health = await resolution.adapter.verifyConnection();
    results.push({
      platform,
      badge: health.badge,
      mode: health.mode,
      message: health.message,
      checkedAt: health.checkedAt,
    });
  }

  res.status(200).json({results});
}

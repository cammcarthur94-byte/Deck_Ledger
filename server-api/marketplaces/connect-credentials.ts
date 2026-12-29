import type {Request, Response} from 'express';
import {checkOrgMarketplaceSyncLimit} from '../../src/lib/billing/serverQuota';
import {
  getDefaultMarketplaceSettings,
  type CardmarketChannelSettings,
  type ManaPoolChannelSettings,
  type TcgplayerChannelSettings,
  type WooCommerceChannelSettings,
} from '../../src/lib/marketplaces/settings';
import {
  authorizeOrgAdminRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import {encryptToken} from '../../src/lib/security/marketplaceCrypto';
import type {MarketplacePlatform} from '../../src/types/domain';

function maskSecret(val: string): string {
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

interface ConnectCredentialsBody {
  orgId?: string;
  platform?: MarketplacePlatform;
  // Mana Pool
  email?: string;
  apiAccessToken?: string;
  // WooCommerce
  storeUrl?: string;
  consumerKey?: string;
  consumerSecret?: string;
  // TCGplayer
  tcgplayerMode?: 'csv' | 'api';
  publicKey?: string;
  privateKey?: string;
  // Cardmarket
  cardmarketMode?: 'csv' | 'api';
  appToken?: string;
  appSecret?: string;
  accessToken?: string;
  accessTokenSecret?: string;
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as ConnectCredentialsBody;
  const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
  const platform = body.platform;

  if (
    !orgId ||
    !platform ||
    !['mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket'].includes(platform)
  ) {
    res.status(400).json({error: 'Valid orgId and marketplace platform are required.'});
    return;
  }

  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(503).json({error: 'Supabase server credentials are not configured.'});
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

  const isCsvOnlyMode =
    (platform === 'tcgplayer' && body.tcgplayerMode !== 'api') ||
    (platform === 'cardmarket' && body.cardmarketMode !== 'api');

  if (!isCsvOnlyMode) {
    const syncLimit = await checkOrgMarketplaceSyncLimit({
      orgId,
      targetPlatform: platform,
      supabase,
    });
    if (!syncLimit.allowed) {
      res.status(syncLimit.status).json({
        error: syncLimit.error,
        code: syncLimit.code,
        connectedCount: syncLimit.connectedCount,
        limit: syncLimit.limit,
      });
      return;
    }
  }

  const now = new Date().toISOString();
  let accountLabel = '';
  let externalStoreId: string | null = null;
  let encryptedAccessToken: string | null = null;
  let encryptedRefreshToken: string | null = null;
  let settings: Record<string, unknown> = {};

  if (platform === 'mana_pool') {
    const email = (body.email ?? '').trim();
    const token = (body.apiAccessToken ?? '').trim();
    if (!email || !token) {
      res.status(400).json({error: 'Account Email and API Access Token are required for Mana Pool.'});
      return;
    }

    try {
      const verifyRes = await fetch('https://manapool.com/api/v1/account', {
        headers: {
          'X-ManaPool-Email': email,
          'X-ManaPool-Access-Token': token,
          Accept: 'application/json',
        },
      });
      if (verifyRes.status === 401 || verifyRes.status === 403) {
        res.status(400).json({
          error: 'Mana Pool rejected your email or API Access Token. Check your Apps & API settings.',
        });
        return;
      }
      if (!verifyRes.ok && verifyRes.status !== 404) {
        res.status(400).json({
          error: `Could not verify Mana Pool account (HTTP ${verifyRes.status}).`,
        });
        return;
      }
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `Could not reach Mana Pool: ${err.message}`
            : 'Could not reach Mana Pool.',
      });
      return;
    }

    accountLabel = email;
    externalStoreId = email;
    encryptedAccessToken = encryptToken(token);
    const defaults = getDefaultMarketplaceSettings('mana_pool') as ManaPoolChannelSettings;
    settings = {
      ...defaults,
      maskedTokenPreview: maskSecret(token),
    };
  } else if (platform === 'woocommerce') {
    const rawUrl = (body.storeUrl ?? '').trim().replace(/\/+$/, '');
    const consumerKey = (body.consumerKey ?? '').trim();
    const consumerSecret = (body.consumerSecret ?? '').trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl) || !consumerKey || !consumerSecret) {
      res.status(400).json({
        error: 'Store URL (https://...), Consumer Key, and Consumer Secret are required.',
      });
      return;
    }

    const basicAuth = Buffer.from(`${consumerKey}:${consumerSecret}`, 'utf8').toString('base64');
    try {
      const verifyRes = await fetch(`${rawUrl}/wp-json/wc/v3/products?per_page=1`, {
        headers: {
          Authorization: `Basic ${basicAuth}`,
          Accept: 'application/json',
        },
      });
      if (verifyRes.status === 401 || verifyRes.status === 403) {
        res.status(400).json({
          error:
            'WooCommerce rejected your Consumer Key or Secret. Ensure the key has Read/Write permissions.',
        });
        return;
      }
      if (verifyRes.status === 404) {
        res.status(400).json({
          error:
            'WooCommerce REST API was not found at /wp-json/wc/v3/products. Ensure Pretty Permalinks are enabled.',
        });
        return;
      }
      if (!verifyRes.ok) {
        res.status(400).json({
          error: `WooCommerce verification failed (HTTP ${verifyRes.status}).`,
        });
        return;
      }
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `Could not connect to WooCommerce store: ${err.message}`
            : 'Could not connect to WooCommerce store.',
      });
      return;
    }

    accountLabel = rawUrl.replace(/^https?:\/\//i, '');
    externalStoreId = rawUrl;
    encryptedAccessToken = encryptToken(`${consumerKey}:${consumerSecret}`);
    const defaults = getDefaultMarketplaceSettings('woocommerce') as WooCommerceChannelSettings;
    settings = {
      ...defaults,
      maskedKeyPreview: maskSecret(consumerKey),
    };
  } else if (platform === 'tcgplayer') {
    const mode = body.tcgplayerMode === 'api' ? 'api' : 'csv';
    const defaults = getDefaultMarketplaceSettings('tcgplayer') as TcgplayerChannelSettings;
    if (mode === 'api') {
      const publicKey = (body.publicKey ?? '').trim();
      const privateKey = (body.privateKey ?? '').trim();
      if (!publicKey || !privateKey) {
        res.status(400).json({
          error: 'Public Key and Private Key are required for TCGplayer Legacy API mode.',
        });
        return;
      }
      accountLabel = `TCGplayer Legacy API (${maskSecret(publicKey)})`;
      externalStoreId = maskSecret(publicKey);
      encryptedAccessToken = encryptToken(publicKey);
      encryptedRefreshToken = encryptToken(privateKey);
      settings = {
        ...defaults,
        connectionMode: 'api',
        maskedPublicKeyPreview: maskSecret(publicKey),
      };
    } else {
      accountLabel = 'TCGplayer CSV Export / Import';
      externalStoreId = 'csv-mode';
      settings = {
        ...defaults,
        connectionMode: 'csv',
      };
    }
  } else if (platform === 'cardmarket') {
    const mode = body.cardmarketMode === 'api' ? 'api' : 'csv';
    const defaults = getDefaultMarketplaceSettings('cardmarket') as CardmarketChannelSettings;
    if (mode === 'api') {
      const appToken = (body.appToken ?? '').trim();
      const appSecret = (body.appSecret ?? '').trim();
      const accessToken = (body.accessToken ?? '').trim();
      const accessTokenSecret = (body.accessTokenSecret ?? '').trim();
      if (!appToken || !appSecret || !accessToken || !accessTokenSecret) {
        res.status(400).json({
          error:
            'App Token, App Secret, Access Token, and Access Token Secret are required for Cardmarket API 2.0.',
        });
        return;
      }
      accountLabel = `Cardmarket API 2.0 (${maskSecret(appToken)})`;
      externalStoreId = maskSecret(appToken);
      encryptedAccessToken = encryptToken(
        JSON.stringify({appToken, appSecret, accessToken, accessTokenSecret}),
      );
      settings = {
        ...defaults,
        connectionMode: 'api',
        maskedTokenPreview: maskSecret(appToken),
      };
    } else {
      accountLabel = 'Cardmarket CSV Export';
      externalStoreId = 'csv-mode';
      settings = {
        ...defaults,
        connectionMode: 'csv',
      };
    }
  }

  const {data: existing} = await supabase
    .from('marketplace_connections')
    .select('id')
    .eq('org_id', orgId)
    .eq('platform', platform)
    .maybeSingle();

  const rowPayload = {
    org_id: orgId,
    platform,
    account_label: accountLabel,
    external_store_id: externalStoreId,
    status: 'connected',
    mode: 'live',
    encrypted_access_token: encryptedAccessToken,
    encrypted_refresh_token: encryptedRefreshToken,
    settings,
    updated_at: now,
  };

  const safeSelectCols =
    'id, org_id, platform, account_label, external_store_id, status, mode, settings, created_at, updated_at';
  const legacySelectCols =
    'id, org_id, platform, account_label, external_store_id, status, mode, created_at, updated_at';

  let savedRow: Record<string, unknown> | null = null;
  if (existing && (existing as {id?: string}).id) {
    const existingId = (existing as {id: string}).id;
    let {data, error} = await supabase
      .from('marketplace_connections')
      .update(rowPayload)
      .eq('id', existingId)
      .select(safeSelectCols)
      .single();
    if (error && /settings/i.test(error.message)) {
      const {settings: _omit, ...legacyPayload} = rowPayload;
      const retry = await supabase
        .from('marketplace_connections')
        .update(legacyPayload)
        .eq('id', existingId)
        .select(legacySelectCols)
        .single();
      data = retry.data as typeof data;
      error = retry.error;
    }
    if (error) {
      res.status(500).json({error: error.message});
      return;
    }
    savedRow = data as Record<string, unknown>;
  } else {
    let {data, error} = await supabase
      .from('marketplace_connections')
      .insert({...rowPayload, created_at: now})
      .select(safeSelectCols)
      .single();
    if (error && /settings/i.test(error.message)) {
      const {settings: _omit, ...legacyPayload} = rowPayload;
      const retry = await supabase
        .from('marketplace_connections')
        .insert({...legacyPayload, created_at: now})
        .select(legacySelectCols)
        .single();
      data = retry.data as typeof data;
      error = retry.error;
    }
    if (error) {
      res.status(500).json({error: error.message});
      return;
    }
    savedRow = data as Record<string, unknown>;
  }

  res.status(200).json({
    ok: true,
    connection: savedRow,
  });
}

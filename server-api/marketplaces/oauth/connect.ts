import crypto from 'crypto';
import type {Request, Response} from 'express';
import {getServiceSupabase} from '../../../src/lib/marketplaces/serverClient';
import type {MarketplacePlatform} from '../../../src/types/domain';

interface OAuthStateEntry {
  orgId: string;
  platform: MarketplacePlatform;
  nonce: string;
  shopDomain?: string;
  expiresAt: number;
}

const g = globalThis as unknown as {
  __deckledgerOAuthStates?: Map<string, OAuthStateEntry>;
};

export function getOAuthStateStore(): Map<string, OAuthStateEntry> {
  if (!g.__deckledgerOAuthStates) {
    g.__deckledgerOAuthStates = new Map<string, OAuthStateEntry>();
  }
  const now = Date.now();
  for (const [k, v] of g.__deckledgerOAuthStates.entries()) {
    if (v.expiresAt <= now) {
      g.__deckledgerOAuthStates.delete(k);
    }
  }
  if (g.__deckledgerOAuthStates.size > 200) {
    const firstKey = g.__deckledgerOAuthStates.keys().next().value;
    if (firstKey) {
      g.__deckledgerOAuthStates.delete(firstKey);
    }
  }
  return g.__deckledgerOAuthStates;
}

function getBaseAppUrl(): string {
  return (process.env.APP_URL || process.env.VITE_APP_URL || 'http://localhost:3000').replace(
    /\/+$/,
    '',
  );
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const platformRaw = String(req.query.platform ?? (req.body as Record<string, unknown>)?.platform ?? '');
  const orgId = String(req.query.orgId ?? (req.body as Record<string, unknown>)?.orgId ?? '').trim();
  const shopDomain = String(
    req.query.shopDomain ?? (req.body as Record<string, unknown>)?.shopDomain ?? '',
  ).trim();

  const validPlatforms: MarketplacePlatform[] = ['shopify', 'ebay', 'square', 'wix'];
  if (!validPlatforms.includes(platformRaw as MarketplacePlatform)) {
    res.status(400).json({error: 'Invalid marketplace platform.'});
    return;
  }
  const platform = platformRaw as MarketplacePlatform;

  const state = crypto.randomBytes(24).toString('hex');
  const nonce = crypto.randomBytes(16).toString('hex');
  const store = getOAuthStateStore();
  store.set(state, {
    orgId: orgId || 'demo-org',
    platform,
    nonce,
    shopDomain: shopDomain || undefined,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });

  // Unpartitioned CSRF nonce cookie for iframe-compatible OAuth popup flow
  res.setHeader(
    'Set-Cookie',
    `dl_oauth_nonce=${nonce}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=600`,
  );

  const redirectUri = `${getBaseAppUrl()}/api/marketplaces/oauth/callback`;
  const supabase = getServiceSupabase();

  let authorizeUrl = '';
  if (platform === 'shopify' && process.env.SHOPIFY_CLIENT_ID && shopDomain) {
    const cleanShop = shopDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const scopes = 'read_products,write_products,read_inventory,write_inventory,read_orders';
    authorizeUrl = `https://${cleanShop}/admin/oauth/authorize?client_id=${encodeURIComponent(
      process.env.SHOPIFY_CLIENT_ID,
    )}&scope=${encodeURIComponent(scopes)}&redirect_uri=${encodeURIComponent(
      redirectUri,
    )}&state=${encodeURIComponent(state)}`;
  } else if (platform === 'ebay' && process.env.EBAY_CLIENT_ID) {
    const ruName = process.env.EBAY_RUNAME || redirectUri;
    authorizeUrl = `https://auth.ebay.com/oauth2/authorize?client_id=${encodeURIComponent(
      process.env.EBAY_CLIENT_ID,
    )}&response_type=code&redirect_uri=${encodeURIComponent(ruName)}&state=${encodeURIComponent(state)}`;
  } else if (platform === 'square' && process.env.SQUARE_APPLICATION_ID) {
    authorizeUrl = `https://connect.squareup.com/oauth2/authorize?client_id=${encodeURIComponent(
      process.env.SQUARE_APPLICATION_ID,
    )}&scope=ITEMS_READ+ITEMS_WRITE+INVENTORY_READ+INVENTORY_WRITE+ORDERS_READ&state=${encodeURIComponent(
      state,
    )}`;
  } else if (platform === 'wix' && process.env.WIX_APP_ID) {
    authorizeUrl = `https://www.wix.com/installer/install?appId=${encodeURIComponent(
      process.env.WIX_APP_ID,
    )}&redirectUrl=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`;
  } else {
    // Provider client credentials not configured on server -> route to local OAuth callback stub
    authorizeUrl = `${redirectUri}?state=${encodeURIComponent(state)}&code=stub_sandbox_code&mode=stub${
      supabase ? '' : '&demo=1'
    }`;
  }

  if (req.headers.accept?.includes('application/json') || req.method === 'POST') {
    res.status(200).json({authorizeUrl, state, redirectUri});
    return;
  }

  res.redirect(302, authorizeUrl);
}

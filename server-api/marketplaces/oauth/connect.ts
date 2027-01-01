import crypto from 'crypto';
import type {Request, Response} from 'express';
import {
  authorizeOrgAdminRequest,
  getServiceSupabase,
} from '../../../src/lib/marketplaces/serverClient';
import type {MarketplacePlatform} from '../../../src/types/domain';

export const SHOPIFY_DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;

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

const OAUTH_STATE_SECRET =
  process.env.MARKETPLACE_ENCRYPTION_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  'deckledger-dev-oauth-secret';

export function signOAuthState(payload: OAuthStateEntry): string {
  const json = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', OAUTH_STATE_SECRET)
    .update(json)
    .digest('base64url');
  return `${json}.${sig}`;
}

export function verifySignedOAuthState(token: string): OAuthStateEntry | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [json, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', OAUTH_STATE_SECRET)
    .update(json)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(json, 'base64url').toString('utf8')) as OAuthStateEntry;
    if (!parsed || typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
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
  if (!orgId) {
    res.status(400).json({error: 'orgId is required.'});
    return;
  }

  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(503).json({error: 'OAuth initiation requires server Supabase configuration.'});
    return;
  }

  const auth = await authorizeOrgAdminRequest({
    supabase,
    authHeader: req.headers?.authorization,
    orgId,
  });
  if (!auth.ok) {
    res.status(auth.status).json({error: auth.error});
    return;
  }

  const cleanShop = shopDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (platform === 'shopify' && cleanShop && !SHOPIFY_DOMAIN_RE.test(cleanShop)) {
    res.status(400).json({error: 'Invalid Shopify store domain.'});
    return;
  }

  const nonce = crypto.randomBytes(16).toString('hex');
  const entry: OAuthStateEntry = {
    orgId,
    platform,
    nonce,
    shopDomain: cleanShop || undefined,
    expiresAt: Date.now() + 10 * 60 * 1000,
  };
  const state = signOAuthState(entry);
  const store = getOAuthStateStore();
  store.set(state, entry);

  // Unpartitioned CSRF nonce cookie for iframe-compatible OAuth popup flow
  res.setHeader(
    'Set-Cookie',
    `dl_oauth_nonce=${nonce}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=600`,
  );

  const redirectUri = `${getBaseAppUrl()}/api/marketplaces/oauth/callback`;

  let authorizeUrl = '';
  if (platform === 'shopify' && process.env.SHOPIFY_CLIENT_ID && cleanShop) {
    const scopes =
      'read_products,write_products,read_inventory,write_inventory,read_locations,read_publications,write_publications,read_metaobjects,write_metaobjects';
    authorizeUrl = `https://${cleanShop}/admin/oauth/authorize?client_id=${encodeURIComponent(
      process.env.SHOPIFY_CLIENT_ID,
    )}&scope=${encodeURIComponent(scopes)}&redirect_uri=${encodeURIComponent(
      redirectUri,
    )}&state=${encodeURIComponent(state)}`;
  } else if (platform === 'ebay' && process.env.EBAY_CLIENT_ID) {
    const ruName = process.env.EBAY_RUNAME || redirectUri;
    const ebayScopes = [
      'https://api.ebay.com/oauth/api_scope',
      'https://api.ebay.com/oauth/api_scope/sell.inventory',
      'https://api.ebay.com/oauth/api_scope/sell.fulfillment',
      'https://api.ebay.com/oauth/api_scope/sell.account.readonly',
    ].join(' ');
    authorizeUrl = `https://auth.ebay.com/oauth2/authorize?client_id=${encodeURIComponent(
      process.env.EBAY_CLIENT_ID,
    )}&response_type=code&redirect_uri=${encodeURIComponent(
      ruName,
    )}&scope=${encodeURIComponent(ebayScopes)}&state=${encodeURIComponent(state)}`;
  } else if (platform === 'square' && process.env.SQUARE_APPLICATION_ID) {
    authorizeUrl = `https://connect.squareup.com/oauth2/authorize?client_id=${encodeURIComponent(
      process.env.SQUARE_APPLICATION_ID,
    )}&redirect_uri=${encodeURIComponent(
      redirectUri,
    )}&scope=ITEMS_READ+ITEMS_WRITE+INVENTORY_READ+INVENTORY_WRITE+ORDERS_READ+MERCHANT_PROFILE_READ&state=${encodeURIComponent(
      state,
    )}`;
  } else if (platform === 'wix' && process.env.WIX_APP_ID) {
    const postInstall = `${redirectUri}?state=${encodeURIComponent(state)}`;
    authorizeUrl = `https://www.wix.com/app-installer?appId=${encodeURIComponent(
      process.env.WIX_APP_ID,
    )}&postInstallationUrl=${encodeURIComponent(postInstall)}`;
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

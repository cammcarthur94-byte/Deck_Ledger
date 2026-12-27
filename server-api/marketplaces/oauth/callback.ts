import type {Request, Response} from 'express';
import {encryptToken} from '../../../src/lib/security/marketplaceCrypto';
import {getServiceSupabase} from '../../../src/lib/marketplaces/serverClient';
import {getOAuthStateStore, verifySignedOAuthState} from './connect';

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      result[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return result;
}

function renderPopupHtml(payload: {type: string; platform: string; mode: string; message: string}) {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>DeckLedger Channel Authorization</title></head>
<body style="font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#0F172A;background:#F8FAFC;">
  <p style="font-size:14px;">${payload.message.replace(/</g, '&lt;')}</p>
  <script>
    (function () {
      var data = ${safeJson};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(data, '*');
        }
      } catch (e) {}
      window.close();
    })();
  </script>
</body>
</html>`;
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'GET') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const state = String(req.query.state ?? '');
  const code = String(req.query.code ?? '');
  const instanceId = String(req.query.instanceId ?? '');
  const store = getOAuthStateStore();
  const entry = state ? (verifySignedOAuthState(state) ?? store.get(state)) : undefined;
  const cookies = parseCookies(req.headers.cookie);

  // Clear CSRF nonce cookie
  res.setHeader(
    'Set-Cookie',
    'dl_oauth_nonce=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0',
  );

  const cookieNonceValid = !cookies.dl_oauth_nonce || cookies.dl_oauth_nonce === entry?.nonce;
  if (!entry || entry.expiresAt <= Date.now() || !cookieNonceValid) {
    res.status(400).send(
      renderPopupHtml({
        type: 'OAUTH_AUTH_ERROR',
        platform: entry?.platform ?? 'unknown',
        mode: 'simulated',
        message: 'Invalid or expired OAuth CSRF state. Please retry from Marketplaces.',
      }),
    );
    return;
  }

  store.delete(state);
  const supabase = getServiceSupabase();
  let storedLive = false;

  if (supabase && (code || instanceId) && code !== 'stub_sandbox_code' && process.env.MARKETPLACE_ENCRYPTION_KEY) {
    if (entry.platform === 'shopify' && entry.shopDomain && process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET) {
      const cleanShop = entry.shopDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
      const tokenRes = await fetch(`https://${cleanShop}/admin/oauth/access_token`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          client_id: process.env.SHOPIFY_CLIENT_ID,
          client_secret: process.env.SHOPIFY_CLIENT_SECRET,
          code,
        }),
      });
      if (tokenRes.ok) {
        const tokenJson = (await tokenRes.json()) as {access_token?: string};
        if (tokenJson.access_token) {
          await supabase.from('marketplace_connections').upsert(
            {
              org_id: entry.orgId,
              platform: 'shopify',
              account_label: cleanShop,
              external_store_id: cleanShop,
              status: 'connected',
              mode: 'live',
              encrypted_access_token: encryptToken(tokenJson.access_token),
              last_synced_at: new Date().toISOString(),
            },
            {onConflict: 'org_id,platform'},
          );
          storedLive = true;
        }
      }
    } else if (entry.platform === 'ebay' && process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET) {
      const basicAuth = Buffer.from(
        `${process.env.EBAY_CLIENT_ID}:${process.env.EBAY_CLIENT_SECRET}`,
        'utf8',
      ).toString('base64');
      const ruName = process.env.EBAY_RUNAME || '';
      const tokenRes = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: ruName,
        }).toString(),
      });
      if (tokenRes.ok) {
        const tokenJson = (await tokenRes.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
        };
        if (tokenJson.access_token) {
          const expiresAt = tokenJson.expires_in
            ? new Date(Date.now() + tokenJson.expires_in * 1000).toISOString()
            : null;
          await supabase.from('marketplace_connections').upsert(
            {
              org_id: entry.orgId,
              platform: 'ebay',
              account_label: 'eBay Seller Account',
              external_store_id: ruName || null,
              status: 'connected',
              mode: 'live',
              encrypted_access_token: encryptToken(tokenJson.access_token),
              encrypted_refresh_token: tokenJson.refresh_token
                ? encryptToken(tokenJson.refresh_token)
                : null,
              token_expires_at: expiresAt,
              last_synced_at: new Date().toISOString(),
            },
            {onConflict: 'org_id,platform'},
          );
          storedLive = true;
        }
      }
    } else if (entry.platform === 'square' && process.env.SQUARE_APPLICATION_ID && process.env.SQUARE_APPLICATION_SECRET) {
      const tokenRes = await fetch('https://connect.squareup.com/oauth2/token', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          client_id: process.env.SQUARE_APPLICATION_ID,
          client_secret: process.env.SQUARE_APPLICATION_SECRET,
          code,
          grant_type: 'authorization_code',
        }),
      });
      if (tokenRes.ok) {
        const tokenJson = (await tokenRes.json()) as {
          access_token?: string;
          refresh_token?: string;
          merchant_id?: string;
          expires_at?: string;
        };
        if (tokenJson.access_token) {
          await supabase.from('marketplace_connections').upsert(
            {
              org_id: entry.orgId,
              platform: 'square',
              account_label: tokenJson.merchant_id || 'Square POS',
              external_store_id: tokenJson.merchant_id || null,
              status: 'connected',
              mode: 'live',
              encrypted_access_token: encryptToken(tokenJson.access_token),
              encrypted_refresh_token: tokenJson.refresh_token
                ? encryptToken(tokenJson.refresh_token)
                : null,
              token_expires_at: tokenJson.expires_at ?? null,
              last_synced_at: new Date().toISOString(),
            },
            {onConflict: 'org_id,platform'},
          );
          storedLive = true;
        }
      }
    } else if (entry.platform === 'wix' && process.env.WIX_APP_ID && process.env.WIX_APP_SECRET) {
      const tokenEndpoint = instanceId
        ? 'https://www.wixapis.com/oauth2/token'
        : 'https://www.wixapis.com/oauth/access';
      const tokenBody = instanceId
        ? {
            grant_type: 'client_credentials',
            client_id: process.env.WIX_APP_ID,
            client_secret: process.env.WIX_APP_SECRET,
            instance_id: instanceId,
          }
        : {
            grant_type: 'authorization_code',
            client_id: process.env.WIX_APP_ID,
            client_secret: process.env.WIX_APP_SECRET,
            code,
          };
      const tokenRes = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(tokenBody),
      });
      if (tokenRes.ok) {
        const tokenJson = (await tokenRes.json()) as {
          access_token?: string;
          refresh_token?: string;
        };
        if (tokenJson.access_token) {
          await supabase.from('marketplace_connections').upsert(
            {
              org_id: entry.orgId,
              platform: 'wix',
              account_label: instanceId ? `Wix Site (${instanceId.slice(0, 8)})` : 'Wix Store',
              external_store_id: instanceId || null,
              status: 'connected',
              mode: 'live',
              encrypted_access_token: encryptToken(tokenJson.access_token),
              encrypted_refresh_token: tokenJson.refresh_token
                ? encryptToken(tokenJson.refresh_token)
                : null,
              last_synced_at: new Date().toISOString(),
            },
            {onConflict: 'org_id,platform'},
          );
          storedLive = true;
        }
      }
    }
  }

  res.status(200).send(
    renderPopupHtml({
      type: 'OAUTH_AUTH_SUCCESS',
      platform: entry.platform,
      mode: storedLive ? 'live' : 'simulated',
      message: storedLive
        ? `Connected live ${entry.platform} store. You may close this window.`
        : `Authorized ${entry.platform} in Simulated sandbox mode (server OAuth client keys not configured).`,
    }),
  );
}

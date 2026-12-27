import type {Request, Response} from 'express';
import {encryptToken} from '../../../src/lib/security/marketplaceCrypto';
import {getServiceSupabase} from '../../../src/lib/marketplaces/serverClient';
import {getOAuthStateStore} from './connect';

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
  const store = getOAuthStateStore();
  const entry = state ? store.get(state) : undefined;
  const cookies = parseCookies(req.headers.cookie);

  // Clear CSRF nonce cookie
  res.setHeader(
    'Set-Cookie',
    'dl_oauth_nonce=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0',
  );

  if (!entry || entry.expiresAt <= Date.now() || cookies.dl_oauth_nonce !== entry.nonce) {
    res.status(400).send(
      renderPopupHtml({
        type: 'OAUTH_AUTH_ERROR',
        platform: 'unknown',
        mode: 'simulated',
        message: 'Invalid or expired OAuth CSRF state. Please retry from Marketplaces.',
      }),
    );
    return;
  }

  store.delete(state);
  const supabase = getServiceSupabase();
  let storedLive = false;

  if (supabase && code && code !== 'stub_sandbox_code') {
    // Perform real Shopify token exchange when provider secrets exist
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
      if (tokenRes.ok && process.env.MARKETPLACE_ENCRYPTION_KEY) {
        const tokenJson = (await tokenRes.json()) as {access_token?: string};
        if (tokenJson.access_token) {
          const encryptedAccessToken = encryptToken(tokenJson.access_token);
          await supabase.from('marketplace_connections').upsert(
            {
              org_id: entry.orgId,
              platform: 'shopify',
              account_label: cleanShop,
              external_store_id: cleanShop,
              status: 'connected',
              mode: 'live',
              encrypted_access_token: encryptedAccessToken,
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

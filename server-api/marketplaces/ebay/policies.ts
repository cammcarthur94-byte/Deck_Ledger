import type {Request, Response} from 'express';
import {
  getDefaultMarketplaceSettings,
  type EbayBusinessPoliciesPayload,
  type EbayPolicyOption,
} from '../../../src/lib/marketplaces/settings';
import {
  authorizeOrgAdminRequest,
  getServiceSupabase,
} from '../../../src/lib/marketplaces/serverClient';
import {decryptToken, encryptToken} from '../../../src/lib/security/marketplaceCrypto';

function getEbayApiBase(): string {
  return process.env.EBAY_SANDBOX === 'true'
    ? 'https://api.sandbox.ebay.com'
    : 'https://api.ebay.com';
}

function fallbackPolicies(note: string): EbayBusinessPoliciesPayload {
  const defaults = getDefaultMarketplaceSettings('ebay');
  const d = defaults as {
    fulfillmentPolicyId: string;
    paymentPolicyId: string;
    returnPolicyId: string;
  };
  return {
    fulfillmentPolicies: [
      {id: d.fulfillmentPolicyId, name: 'Tracked Singles & PWE Default'},
      {id: 'ebay-expedited-parcel', name: 'Expedited Parcel (High-Value)'},
    ],
    paymentPolicies: [
      {id: d.paymentPolicyId, name: 'eBay Managed Payments (Immediate Pay)'},
    ],
    returnPolicies: [
      {id: d.returnPolicyId, name: '30-Day Buyer-Paid Returns'},
      {id: 'ebay-no-returns', name: 'No Returns Accepted (Final Sale)'},
    ],
    source: 'practice_defaults',
    note,
  };
}

interface PolicyFetchResult {
  items: EbayPolicyOption[];
  status: number;
}

async function fetchEbayPolicyList(
  url: string,
  accessToken: string,
  listKey: string,
  idKey: string,
): Promise<PolicyFetchResult> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    return {items: [], status: res.status};
  }
  const json = (await res.json()) as Record<string, unknown>;
  const rawList = Array.isArray(json[listKey]) ? json[listKey] : [];
  const items = rawList
    .map((item) => {
      const rec = item as Record<string, unknown>;
      const id = String(rec[idKey] ?? '').trim();
      const baseName = String(rec.name ?? id).trim();
      if (!id) return null;

      // Append a brief shipping summary for fulfillment policies when available
      if (listKey === 'fulfillmentPolicies' && Array.isArray(rec.shippingOptions)) {
        const firstOpt = rec.shippingOptions[0] as Record<string, unknown> | undefined;
        const costType = typeof firstOpt?.costType === 'string' ? firstOpt.costType : '';
        const services = Array.isArray(firstOpt?.shippingServices)
          ? (firstOpt.shippingServices[0] as Record<string, unknown> | undefined)
          : undefined;
        const isFree = services?.freeShipping === true;
        const suffix = isFree
          ? 'Free shipping'
          : costType === 'CALCULATED'
            ? 'Calculated'
            : costType === 'FLAT_RATE'
              ? 'Flat rate'
              : '';
        if (suffix && !baseName.toLowerCase().includes(suffix.toLowerCase())) {
          return {id, name: `${baseName} (${suffix})`};
        }
      }

      return {id, name: baseName};
    })
    .filter((v): v is EbayPolicyOption => Boolean(v));

  return {items, status: res.status};
}

async function refreshEbayAccessToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken?: string;
} | null> {
  const clientId = process.env.EBAY_CLIENT_ID;
  const clientSecret = process.env.EBAY_CLIENT_SECRET;
  if (!clientId || !clientSecret || !refreshToken) {
    return null;
  }

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch(`${getEbayApiBase()}/identity/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      scope: [
        'https://api.ebay.com/oauth/api_scope',
        'https://api.ebay.com/oauth/api_scope/sell.inventory',
        'https://api.ebay.com/oauth/api_scope/sell.fulfillment',
        'https://api.ebay.com/oauth/api_scope/sell.account.readonly',
      ].join(' '),
    }).toString(),
  });

  if (!res.ok) {
    return null;
  }
  const json = (await res.json()) as {access_token?: string; refresh_token?: string};
  if (!json.access_token) {
    return null;
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
  };
}

async function fetchAllPoliciesForMarketplace(
  baseUrl: string,
  marketplaceId: string,
  accessToken: string,
) {
  const mp = encodeURIComponent(marketplaceId);
  return Promise.all([
    fetchEbayPolicyList(
      `${baseUrl}/sell/account/v1/fulfillment_policy?marketplace_id=${mp}`,
      accessToken,
      'fulfillmentPolicies',
      'fulfillmentPolicyId',
    ),
    fetchEbayPolicyList(
      `${baseUrl}/sell/account/v1/payment_policy?marketplace_id=${mp}`,
      accessToken,
      'paymentPolicies',
      'paymentPolicyId',
    ),
    fetchEbayPolicyList(
      `${baseUrl}/sell/account/v1/return_policy?marketplace_id=${mp}`,
      accessToken,
      'returnPolicies',
      'returnPolicyId',
    ),
  ]);
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as {orgId?: string; marketplaceId?: string};
  const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
  const marketplaceId =
    typeof body.marketplaceId === 'string' && body.marketplaceId.trim()
      ? body.marketplaceId.trim()
      : 'EBAY_CA';

  const supabase = getServiceSupabase();
  if (!supabase) {
    res
      .status(200)
      .json(fallbackPolicies('Practice Mode defaults loaded (connect live eBay to sync policies).'));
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

  const {data: conn} = await supabase
    .from('marketplace_connections')
    .select('id, mode, encrypted_access_token, encrypted_refresh_token')
    .eq('org_id', orgId)
    .eq('platform', 'ebay')
    .maybeSingle();

  const row = conn as {
    id?: string;
    mode?: string;
    encrypted_access_token?: string | null;
    encrypted_refresh_token?: string | null;
  } | null;

  if (!row || row.mode !== 'live' || !row.encrypted_access_token) {
    res
      .status(200)
      .json(
        fallbackPolicies(
          'Using default policy presets. Connect live eBay to sync policies from your seller account.',
        ),
      );
    return;
  }

  try {
    const baseUrl = getEbayApiBase();
    let accessToken = decryptToken(row.encrypted_access_token);
    let [fulfillment, payment, ret] = await fetchAllPoliciesForMarketplace(
      baseUrl,
      marketplaceId,
      accessToken,
    );

    // Refresh expired OAuth access token automatically if eBay returned 401
    const has401 =
      fulfillment.status === 401 || payment.status === 401 || ret.status === 401;
    if (has401 && row.encrypted_refresh_token) {
      const refreshed = await refreshEbayAccessToken(decryptToken(row.encrypted_refresh_token));
      if (refreshed) {
        accessToken = refreshed.accessToken;
        const updatePatch: Record<string, string> = {
          encrypted_access_token: encryptToken(refreshed.accessToken),
          updated_at: new Date().toISOString(),
        };
        if (refreshed.refreshToken) {
          updatePatch.encrypted_refresh_token = encryptToken(refreshed.refreshToken);
        }
        if (row.id) {
          await supabase
            .from('marketplace_connections')
            .update(updatePatch)
            .eq('id', row.id);
        }
        [fulfillment, payment, ret] = await fetchAllPoliciesForMarketplace(
          baseUrl,
          marketplaceId,
          accessToken,
        );
      }
    }

    const has403 =
      fulfillment.status === 403 || payment.status === 403 || ret.status === 403;

    if (
      fulfillment.items.length === 0 &&
      payment.items.length === 0 &&
      ret.items.length === 0
    ) {
      const note = has403
        ? 'Your eBay connection needs updated permissions to read Business Policies. Click Reconnect eBay to grant policy access.'
        : 'No eBay Business Policies were returned (check Business Policies opt-in on eBay or reconnect eBay). Showing default presets.';
      res.status(200).json(fallbackPolicies(note));
      return;
    }

    const fb = fallbackPolicies('');
    const payload: EbayBusinessPoliciesPayload = {
      fulfillmentPolicies:
        fulfillment.items.length > 0 ? fulfillment.items : fb.fulfillmentPolicies,
      paymentPolicies: payment.items.length > 0 ? payment.items : fb.paymentPolicies,
      returnPolicies: ret.items.length > 0 ? ret.items : fb.returnPolicies,
      source: 'live_ebay',
      note: 'Synced from your eBay seller account.',
    };

    res.status(200).json(payload);
  } catch (err) {
    res
      .status(200)
      .json(
        fallbackPolicies(
          err instanceof Error
            ? `Could not reach eBay (${err.message}). Showing default presets.`
            : 'Could not reach eBay. Showing default presets.',
        ),
      );
  }
}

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
import {decryptToken} from '../../../src/lib/security/marketplaceCrypto';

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

async function fetchEbayPolicyList(
  url: string,
  accessToken: string,
  listKey: string,
  idKey: string,
): Promise<EbayPolicyOption[]> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    return [];
  }
  const json = (await res.json()) as Record<string, unknown>;
  const rawList = Array.isArray(json[listKey]) ? json[listKey] : [];
  return rawList
    .map((item) => {
      const rec = item as Record<string, unknown>;
      const id = String(rec[idKey] ?? '').trim();
      const name = String(rec.name ?? id).trim();
      return id ? {id, name} : null;
    })
    .filter((v): v is EbayPolicyOption => Boolean(v));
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
    .select('mode, encrypted_access_token')
    .eq('org_id', orgId)
    .eq('platform', 'ebay')
    .maybeSingle();

  const row = conn as {mode?: string; encrypted_access_token?: string | null} | null;
  if (!row || row.mode !== 'live' || !row.encrypted_access_token) {
    res
      .status(200)
      .json(fallbackPolicies('Using default policy presets. Connect live eBay to refresh from your seller account.'));
    return;
  }

  try {
    const accessToken = decryptToken(row.encrypted_access_token);
    const [fulfillmentPolicies, paymentPolicies, returnPolicies] = await Promise.all([
      fetchEbayPolicyList(
        `https://api.ebay.com/sell/account/v1/fulfillment_policy?marketplace_id=${encodeURIComponent(marketplaceId)}`,
        accessToken,
        'fulfillmentPolicies',
        'fulfillmentPolicyId',
      ),
      fetchEbayPolicyList(
        `https://api.ebay.com/sell/account/v1/payment_policy?marketplace_id=${encodeURIComponent(marketplaceId)}`,
        accessToken,
        'paymentPolicies',
        'paymentPolicyId',
      ),
      fetchEbayPolicyList(
        `https://api.ebay.com/sell/account/v1/return_policy?marketplace_id=${encodeURIComponent(marketplaceId)}`,
        accessToken,
        'returnPolicies',
        'returnPolicyId',
      ),
    ]);

    if (
      fulfillmentPolicies.length === 0 &&
      paymentPolicies.length === 0 &&
      returnPolicies.length === 0
    ) {
      res
        .status(200)
        .json(
          fallbackPolicies(
            'Could not read eBay Business Policies (check Business Policies opt-in or reconnect eBay). Showing default presets.',
          ),
        );
      return;
    }

    const fb = fallbackPolicies('');
    const payload: EbayBusinessPoliciesPayload = {
      fulfillmentPolicies:
        fulfillmentPolicies.length > 0 ? fulfillmentPolicies : fb.fulfillmentPolicies,
      paymentPolicies: paymentPolicies.length > 0 ? paymentPolicies : fb.paymentPolicies,
      returnPolicies: returnPolicies.length > 0 ? returnPolicies : fb.returnPolicies,
      source: 'live_ebay',
    };
    res.status(200).json(payload);
  } catch {
    res
      .status(200)
      .json(fallbackPolicies('Could not reach eBay right now. Showing default policy presets.'));
  }
}

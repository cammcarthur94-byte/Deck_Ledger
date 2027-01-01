import type {Request, Response} from 'express';
import {getServiceSupabase} from '../../../src/lib/marketplaces/serverClient';
import {decryptToken} from '../../../src/lib/security/marketplaceCrypto';

export default async function handler(req: Request, res: Response): Promise<void> {
  const orgId = String((req.body as {orgId?: string} | undefined)?.orgId ?? '').trim();
  const supabase = getServiceSupabase();
  if (!supabase) { res.status(500).json({error: 'no supabase'}); return; }
  const {data: conn, error} = await supabase
    .from('marketplace_connections')
    .select('id, encrypted_access_token')
    .eq('org_id', orgId)
    .eq('platform', 'ebay')
    .maybeSingle();
  if (error || !conn?.encrypted_access_token) { res.status(404).json({error: error?.message ?? 'no connection'}); return; }
  const token = decryptToken(conn.encrypted_access_token as string);
  const identity = await fetch('https://apiz.ebay.com/commerce/identity/v1/user/', {
    headers: {Authorization: `Bearer ${token}`, Accept: 'application/json'},
  }).catch((e) => ({status: 0, text: async () => String(e)}));
  const identityText = await identity.text();
  const trading = await fetch('https://api.ebay.com/ws/api.dll', {
    method: 'POST',
    headers: {
      'X-EBAY-API-CALL-NAME': 'GetUser',
      'X-EBAY-API-SITEID': '0',
      'X-EBAY-API-COMPATIBILITY-LEVEL': '1193',
      'X-EBAY-API-IAF-TOKEN': token,
      'Content-Type': 'text/xml',
    },
    body: '<?xml version="1.0" encoding="utf-8"?><GetUserRequest xmlns="urn:ebay:apis:eBLBaseComponents"><DetailLevel>ReturnAll</DetailLevel></GetUserRequest>',
  }).catch((e) => ({status: 0, text: async () => String(e)}));
  const tradingText = await trading.text();
  res.status(200).json({identityStatus: identity.status, identityBody: identityText, tradingStatus: trading.status, tradingBody: tradingText});
}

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
  const r = await fetch('https://api.ebay.com/sell/inventory/v1/location/main-shop', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Accept-Language': 'en-CA',
      'Content-Language': 'en-CA',
    },
    body: JSON.stringify({
      location: {
        address: {
          addressLine1: '387 Equestrian Way',
          city: 'Cambridge',
          stateOrProvince: 'ON',
          postalCode: 'N3E0B9',
          country: 'CA',
        },
      },
      name: 'Lighthouse TCG',
      merchantLocationStatus: 'ENABLED',
      locationTypes: ['WAREHOUSE'],
      phone: '5192776239',
    }),
  });
  const text = await r.text();
  res.status(200).json({status: r.status, body: text});
}

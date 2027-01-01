import type {Request, Response} from 'express';
import {getServiceSupabase} from '../../../src/lib/marketplaces/serverClient';
import {decryptToken} from '../../../src/lib/security/marketplaceCrypto';

export default async function handler(req: Request, res: Response): Promise<void> {
  const orgId = String((req.body as {orgId?: string} | undefined)?.orgId ?? '').trim();
  const categoryId = String((req.body as {categoryId?: string} | undefined)?.categoryId ?? '183454');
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
  const headers = {Authorization: `Bearer ${token}`, Accept: 'application/json', 'Accept-Language': 'en-CA'};
  const treeRes = await fetch('https://api.ebay.com/commerce/taxonomy/v1/get_default_category_tree_id?marketplace_id=EBAY_CA', {headers});
  const treeText = await treeRes.text();
  let treeId = '';
  try { treeId = String(JSON.parse(treeText).categoryTreeId ?? ''); } catch {}
  if (!treeId) { res.status(200).json({stage: 'tree', status: treeRes.status, body: treeText}); return; }
  const aspectsRes = await fetch(`https://api.ebay.com/commerce/taxonomy/v1/category_tree/${treeId}/get_item_aspects_for_category?category_id=${categoryId}`, {headers});
  const aspectsText = await aspectsRes.text();
  let aspects: unknown = aspectsText;
  try { aspects = JSON.parse(aspectsText); } catch {}
  res.status(200).json({stage: 'aspects', status: aspectsRes.status, treeId, aspects});
}

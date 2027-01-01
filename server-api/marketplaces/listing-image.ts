import type {Request, Response} from 'express';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {
  resolveListingImageUrl,
  type ListingImageCandidateItem,
  type ListingImageOrgSettings,
} from '../../src/lib/images/listingImageResolver';

export default async function handler(req: Request, res: Response): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }
  const itemId = String(req.query?.itemId ?? '').trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(itemId)) {
    res.status(400).json({error: 'Invalid item id.'});
    return;
  }
  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(503).json({error: 'Storage unavailable.'});
    return;
  }

  const imageColumns =
    'org_id, listing_image_source, scan_image_url, catalog_image_url, watermarked_image_url, image_url, list_price, market_price';
  let itemRes = await supabase
    .from('inventory_items')
    .select(imageColumns)
    .eq('id', itemId)
    .maybeSingle();
  if (
    itemRes.error &&
    /listing_image_source|scan_image_url|catalog_image_url|watermarked_image_url/i.test(
      itemRes.error.message,
    )
  ) {
    itemRes = await supabase
      .from('inventory_items')
      .select('org_id, image_url, list_price, market_price')
      .eq('id', itemId)
      .maybeSingle();
  }
  const item = itemRes.data as
    | (ListingImageCandidateItem & {org_id?: string | null})
    | null;

  let orgSettings: ListingImageOrgSettings | null = null;
  if (item?.org_id) {
    const {data: org, error: orgErr} = await supabase
      .from('organizations')
      .select('settings')
      .eq('id', item.org_id)
      .maybeSingle();
    if (!orgErr && org && typeof org.settings === 'object') {
      orgSettings = org.settings as ListingImageOrgSettings;
    }
  }

  const rawUrl = resolveListingImageUrl(item, orgSettings) ?? '';
  const signMarker = '/storage/v1/object/sign/card-photos/';
  const publicMarker = '/storage/v1/object/public/card-photos/';
  const signIndex = rawUrl.indexOf(signMarker);
  const publicIndex = rawUrl.indexOf(publicMarker);
  const marker = signIndex >= 0 ? signMarker : publicMarker;
  const markerIndex = signIndex >= 0 ? signIndex : publicIndex;
  if (markerIndex < 0) {
    res.status(404).json({error: 'Image not found.'});
    return;
  }
  const storagePath = decodeURIComponent(rawUrl.slice(markerIndex + marker.length).split('?')[0]);
  const {data: blob, error} = await supabase.storage.from('card-photos').download(storagePath);
  if (error || !blob) {
    res.status(404).json({error: 'Image not found.'});
    return;
  }
  res.setHeader('Content-Type', blob.type || 'image/webp');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  if (req.method === 'HEAD') {
    res.status(200).end();
    return;
  }
  const buffer = Buffer.from(await blob.arrayBuffer());
  res.status(200).send(buffer);
}

import type {Request, Response} from 'express';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';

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
  const {data: item} = await supabase
    .from('inventory_items')
    .select('image_url')
    .eq('id', itemId)
    .maybeSingle();
  const rawUrl = typeof item?.image_url === 'string' ? item.image_url.trim() : '';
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

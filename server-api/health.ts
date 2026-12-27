import type {Request, Response} from 'express';
import {getServiceSupabase} from '../src/lib/marketplaces/serverClient';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const timestamp = new Date().toISOString();
  const checks: {
    app: 'ok';
    supabase: 'ok' | 'unconfigured' | 'error';
    catalog_cache_latest_at: string | null;
  } = {
    app: 'ok',
    supabase: 'unconfigured',
    catalog_cache_latest_at: null,
  };

  const supabase = getServiceSupabase();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('card_catalog_cache')
        .select('price_updated_at')
        .order('price_updated_at', {ascending: false})
        .limit(1)
        .maybeSingle();

      if (error) {
        checks.supabase = 'error';
        res.status(503).json({ok: false, status: 'degraded', timestamp, checks});
        return;
      }

      checks.supabase = 'ok';
      checks.catalog_cache_latest_at =
        (data as {price_updated_at?: string | null} | null)?.price_updated_at ?? null;
    } catch {
      checks.supabase = 'error';
      res.status(503).json({ok: false, status: 'degraded', timestamp, checks});
      return;
    }
  }

  res.status(200).json({
    ok: true,
    status: 'healthy',
    timestamp,
    checks,
  });
}

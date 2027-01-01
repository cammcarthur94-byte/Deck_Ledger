import type {Request, Response} from 'express';
import {
  getServiceSupabase,
  resolveAuthenticatedOrg,
} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';

function parseRpcError(err: unknown, fallback: string): {status: number; message: string} {
  const raw =
    err && typeof err === 'object' && 'message' in err
      ? String((err as {message?: unknown}).message ?? '')
      : err instanceof Error
        ? err.message
        : '';
  const match = raw.match(/LOT_ERROR:(\d{3}):([\s\S]*)/);
  if (match) {
    return {status: Number(match[1]), message: match[2].trim()};
  }
  return {status: 500, message: fallback};
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }
  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(503).json({error: 'Database service unavailable'});
    return;
  }
  const auth = await resolveAuthenticatedOrg(req, supabase);
  if (!auth.ok) {
    res.status(auth.status).json({error: auth.error});
    return;
  }

  const rawLotId =
    typeof req.query?.lotItemId === 'string'
      ? req.query.lotItemId
      : typeof (req.body as {lotItemId?: unknown} | undefined)?.lotItemId === 'string'
        ? String((req.body as {lotItemId: string}).lotItemId)
        : '';
  const lotItemId = rawLotId.trim();
  if (!lotItemId) {
    res.status(400).json({error: 'lotItemId is required.'});
    return;
  }
  if (!/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(lotItemId)) {
    res.status(400).json({error: 'lotItemId must be a valid UUID.'});
    return;
  }

  const {data, error} = await supabase.rpc('break_up_inventory_lot', {
    p_org_id: auth.orgId,
    p_lot_item_id: lotItemId,
  });
  if (error) {
    const mapped = parseRpcError(error, 'Could not break up inventory lot.');
    if (mapped.status >= 500) {
      reportError(error, 'api/inventory/lots/break-up', {orgId: auth.orgId});
    }
    res.status(mapped.status).json({error: mapped.message});
    return;
  }

  const result = (data ?? {}) as Record<string, unknown>;
  res.status(200).json({
    ok: true,
    lotItemId,
    restoredComponents:
      typeof result.restoredComponents === 'number' ? result.restoredComponents : 0,
    title: typeof result.title === 'string' ? result.title : undefined,
  });
}

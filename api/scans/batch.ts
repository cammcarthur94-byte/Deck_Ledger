import type {Request, Response} from 'express';
import {
  authorizeOrgMemberRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {listBatchScanItems} from '../../src/lib/scanning/pairingStore';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'GET') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const batchId = typeof req.query?.batchId === 'string' ? req.query.batchId.trim() : '';
  if (!batchId) {
    res.status(400).json({error: 'batchId is required.'});
    return;
  }

  try {
    const supabase = getServiceSupabase();
    if (supabase) {
      const {data: sessionRow, error: sessionErr} = await supabase
        .from('scan_sessions')
        .select('org_id')
        .eq('id', batchId)
        .maybeSingle();

      if (sessionErr || !sessionRow) {
        // Still require authentication before revealing whether a batch exists
        const token = req.headers?.authorization?.replace(/^Bearer\s+/i, '').trim();
        if (!token) {
          res.status(401).json({error: 'Missing Authorization Bearer token.'});
          return;
        }
        res.status(404).json({error: 'Scan session not found.'});
        return;
      }

      const auth = await authorizeOrgMemberRequest({
        supabase,
        authHeader: req.headers?.authorization,
        orgId: (sessionRow as {org_id: string}).org_id,
      });
      if (!auth.ok) {
        res.status(auth.status).json({error: auth.error});
        return;
      }
    }

    const items = await listBatchScanItems({batchId, supabase});
    res.status(200).json({items});
  } catch (err) {
    reportError(err, 'api/scans/batch', {batchId});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to fetch batch scans.',
    });
  }
}

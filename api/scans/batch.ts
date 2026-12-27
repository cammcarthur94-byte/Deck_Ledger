import type {Request, Response} from 'express';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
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
    const items = await listBatchScanItems({batchId, supabase});
    res.status(200).json({items});
  } catch (err) {
    reportError(err, 'api/scans/batch', {batchId});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to fetch batch scans.',
    });
  }
}

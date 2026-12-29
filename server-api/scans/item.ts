import type {Request, Response} from 'express';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {
  listBatchScanItems,
  upsertInMemoryBatchScanItem,
  validatePairingCredential,
} from '../../src/lib/scanning/pairingStore';

const ALLOWED_CONDITIONS = new Set(['NM', 'LP', 'MP', 'HP', 'DMG']);
const ALLOWED_STATUSES = new Set(['manual_review', 'confirmed', 'matched']);

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'PATCH' && req.method !== 'DELETE') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const pairingToken =
    typeof body.pairingToken === 'string'
      ? body.pairingToken.trim()
      : typeof req.query?.pairingToken === 'string'
        ? req.query.pairingToken.trim()
        : '';
  const itemId =
    typeof body.itemId === 'string'
      ? body.itemId.trim()
      : typeof req.query?.itemId === 'string'
        ? req.query.itemId.trim()
        : '';

  if (!pairingToken || !itemId) {
    res.status(400).json({error: 'pairingToken and itemId are required.'});
    return;
  }

  const supabase = getServiceSupabase();
  const pairing = await validatePairingCredential({token: pairingToken, supabase});
  if (!pairing.ok) {
    res.status(pairing.status).json({error: pairing.error});
    return;
  }

  const {org_id: orgId, batch_id: batchId} = pairing.session;

  try {
    if (req.method === 'PATCH') {
      const updates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (typeof body.condition === 'string') {
        const cond = body.condition.trim().toUpperCase();
        if (!ALLOWED_CONDITIONS.has(cond)) {
          res.status(400).json({error: 'Invalid condition. Expected NM, LP, MP, HP, or DMG.'});
          return;
        }
        updates.condition = cond;
      }
      if (typeof body.status === 'string') {
        const status = body.status.trim();
        if (!ALLOWED_STATUSES.has(status)) {
          res.status(400).json({error: 'Invalid status.'});
          return;
        }
        updates.status = status;
      }
      if (typeof body.diagnosticReason === 'string') {
        updates.diagnostic_reason = body.diagnosticReason.trim() || null;
      }

      if (supabase) {
        const {data, error} = await supabase
          .from('scan_items')
          .update(updates)
          .eq('id', itemId)
          .eq('org_id', orgId)
          .eq('session_id', batchId)
          .select('*')
          .single();
        if (error || !data) {
          res.status(404).json({error: error?.message || 'Scan item not found.'});
          return;
        }
        res.status(200).json({ok: true, item: data});
        return;
      }

      const items = await listBatchScanItems({batchId});
      const existing = items.find((item) => item.id === itemId);
      if (!existing) {
        res.status(404).json({error: 'Scan item not found.'});
        return;
      }
      const next = {
        ...existing,
        ...(typeof updates.condition === 'string' ? {condition: updates.condition} : {}),
        ...(typeof updates.status === 'string' ? {status: updates.status as typeof existing.status} : {}),
        ...(updates.diagnostic_reason !== undefined
          ? {diagnostic_reason: updates.diagnostic_reason as string | null}
          : {}),
        updated_at: String(updates.updated_at),
      };
      upsertInMemoryBatchScanItem(batchId, next);
      res.status(200).json({ok: true, item: next});
      return;
    }

    // DELETE
    if (supabase) {
      const {error} = await supabase
        .from('scan_items')
        .delete()
        .eq('id', itemId)
        .eq('org_id', orgId)
        .eq('session_id', batchId);
      if (error) {
        res.status(500).json({error: error.message});
        return;
      }
      res.status(200).json({ok: true, deletedId: itemId});
      return;
    }

    res.status(200).json({ok: true, deletedId: itemId});
  } catch (err) {
    reportError(err, 'api/scans/item', {orgId, batchId, itemId});
    res.status(500).json({error: 'Failed to update scan item.'});
  }
}

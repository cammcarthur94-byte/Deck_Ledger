import type {Request, Response} from 'express';
import type {InventoryRollbackSnapshot} from '../../src/lib/inventory/csvImporter';
import {
  getServiceSupabase,
  resolveAuthenticatedOrg,
} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';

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

  const body = (req.body ?? {}) as {activityLogId?: string};
  const activityLogId = typeof body.activityLogId === 'string' ? body.activityLogId.trim() : '';
  if (!activityLogId) {
    res.status(400).json({error: 'Missing activityLogId'});
    return;
  }

  try {
    const {data: entry, error: fetchErr} = await supabase
      .from('activity_log')
      .select('*')
      .eq('id', activityLogId)
      .eq('org_id', auth.orgId)
      .single();

    if (fetchErr || !entry) {
      res.status(404).json({error: 'Activity log entry not found'});
      return;
    }

    const meta = ((entry as {metadata?: Record<string, unknown>}).metadata ?? {}) as Record<
      string,
      unknown
    >;
    if (meta.rolled_back_at) {
      res.status(400).json({error: 'This import batch has already been rolled back.'});
      return;
    }

    const rollback = (meta.rollback ?? {}) as {
      created_ids?: string[];
      previous_snapshots?: InventoryRollbackSnapshot[];
    };
    const createdIds = Array.isArray(rollback.created_ids) ? rollback.created_ids : [];
    const previousSnapshots = Array.isArray(rollback.previous_snapshots)
      ? rollback.previous_snapshots
      : [];

    if (createdIds.length > 0) {
      for (let i = 0; i < createdIds.length; i += 200) {
        const chunk = createdIds.slice(i, i + 200);
        const {error: delErr} = await supabase
          .from('inventory_items')
          .delete()
          .eq('org_id', auth.orgId)
          .in('id', chunk);
        if (delErr) {
          throw new Error(`Failed to delete imported items: ${delErr.message}`);
        }
      }
    }

    if (previousSnapshots.length > 0) {
      const nowIso = new Date().toISOString();
      await Promise.all(
        previousSnapshots.map(async (snap) => {
          const {error: updErr} = await supabase
            .from('inventory_items')
            .update({
              quantity: snap.quantity,
              list_price: snap.list_price,
              market_price: snap.market_price,
              status: snap.status,
              location_id: snap.location_id,
              location_slot: snap.location_slot,
              updated_at: nowIso,
            })
            .eq('id', snap.id)
            .eq('org_id', auth.orgId);
          if (updErr) {
            throw new Error(`Failed to restore item ${snap.id}: ${updErr.message}`);
          }
        }),
      );
    }

    const rolledBackAt = new Date().toISOString();
    await supabase
      .from('activity_log')
      .update({
        metadata: {
          ...meta,
          status: 'Rolled Back',
          rolled_back_at: rolledBackAt,
        },
      })
      .eq('id', activityLogId)
      .eq('org_id', auth.orgId);

    res.status(200).json({
      deletedCount: createdIds.length,
      restoredCount: previousSnapshots.length,
      rolledBackAt,
    });
  } catch (err) {
    reportError(err, 'api/csv/rollback-import', {
      orgId: auth.orgId,
      activityLogId,
    });
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Rollback failed.',
    });
  }
}

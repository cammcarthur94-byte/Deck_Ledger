import type {Request, Response} from 'express';
import {checkOrgInventoryLimit} from '../../src/lib/billing/serverQuota';
import {
  planInventoryImportBatch,
  type DuplicateImportMode,
  type InventoryQuantityMode,
  type InventoryRollbackSnapshot,
  type MappedCsvImportRow,
} from '../../src/lib/inventory/csvImporter';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {sanitizeInventoryImageUrl} from '../../src/lib/workspaceDb';
import type {InventoryItem, Organization, StorageLocation} from '../../src/types/domain';

async function resolveAuthenticatedOrg(
  req: Request,
  supabase: NonNullable<ReturnType<typeof getServiceSupabase>>,
): Promise<
  | {ok: true; orgId: string; userId: string; email: string | null}
  | {ok: false; status: number; error: string}
> {
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
  const token = authHeader?.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return {ok: false, status: 401, error: 'Missing Authorization Bearer token.'};
  }
  const {data: userData, error: userErr} = await supabase.auth.getUser(token);
  if (userErr || !userData.user) {
    return {ok: false, status: 401, error: 'Invalid or expired session token.'};
  }
  const {data: member, error: memberErr} = await supabase
    .from('org_members')
    .select('org_id')
    .eq('user_id', userData.user.id)
    .limit(1)
    .maybeSingle();
  if (memberErr || !member) {
    return {ok: false, status: 403, error: 'User does not belong to an organization.'};
  }
  return {
    ok: true,
    orgId: (member as {org_id: string}).org_id,
    userId: userData.user.id,
    email: userData.user.email ?? null,
  };
}

interface CommitRequestBody {
  rows?: MappedCsvImportRow[];
  duplicateMode?: DuplicateImportMode;
  quantityMode?: InventoryQuantityMode;
  defaultLocationId?: string | null;
  importBatchId?: string;
  finalizeLog?: {
    filename: string;
    totalRows: number;
    added: number;
    merged: number;
    skipped: number;
    errors: number;
    importBatchId?: string;
    createdIds?: string[];
    previousSnapshots?: InventoryRollbackSnapshot[];
    problemRows?: Array<{
      rowNumber: number;
      status: string;
      reason: string;
      summary: string;
    }>;
  };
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

  const body = (req.body ?? {}) as CommitRequestBody;
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 250) : [];
  const duplicateMode: DuplicateImportMode =
    body.duplicateMode === 'separate' ? 'separate' : 'merge';
  const quantityMode: InventoryQuantityMode =
    body.quantityMode === 'exact' || body.quantityMode === 'full_sync'
      ? body.quantityMode
      : 'add';
  const defaultLocationId = body.defaultLocationId ?? null;

  // Enforce server-side numeric bounds
  const sanitizedRows: MappedCsvImportRow[] = rows.filter(
    (r) =>
      r &&
      typeof r.title === 'string' &&
      r.title.trim().length > 0 &&
      Number.isFinite(r.quantity) &&
      r.quantity >= 1 &&
      Number.isFinite(r.purchase_cost) &&
      r.purchase_cost >= 0 &&
      (r.market_price === null || (Number.isFinite(r.market_price) && r.market_price >= 0)),
  );

  try {
    const [orgRes, locRes, existingRes] = await Promise.all([
      supabase.from('organizations').select('*').eq('id', auth.orgId).single(),
      supabase
        .from('storage_locations')
        .select('*')
        .eq('org_id', auth.orgId),
      (duplicateMode === 'merge' || quantityMode !== 'add' || sanitizedRows.some((r) => Boolean(r.deckledger_id))) &&
      sanitizedRows.length > 0
        ? supabase
            .from('inventory_items')
            .select(
              'id, org_id, sku, category, title, set_name, card_number, condition, finish, language, grading_company, grade_value, quantity, is_bulk, cost_basis, purchase_cost, market_price, market_price_usd, list_price, location_id, location_slot, image_url, status, notes, tcgplayer_id, deleted_at, created_at, updated_at',
            )
            .eq('org_id', auth.orgId)
            .is('deleted_at', null)
        : Promise.resolve({data: [] as InventoryItem[], error: null}),
    ]);

    if (orgRes.error || !orgRes.data) {
      res.status(404).json({error: 'Organization not found'});
      return;
    }

    const organization = orgRes.data as Organization;
    const locations = (locRes.data ?? []) as StorageLocation[];
    const existingItems = (existingRes.data ?? []) as InventoryItem[];

    const plan = planInventoryImportBatch({
      orgId: auth.orgId,
      rows: sanitizedRows,
      existingItems,
      locations,
      defaultLocationId,
      duplicateMode,
      quantityMode,
      organization,
    });

    if (plan.inserts.length > 0) {
      const limitCheck = await checkOrgInventoryLimit({
        orgId: auth.orgId,
        additionalItems: plan.inserts.length,
        supabase,
      });
      if (!limitCheck.allowed) {
        res.status(limitCheck.status).json({
          error: limitCheck.error,
          code: limitCheck.code,
          currentCount: limitCheck.currentCount,
          limit: limitCheck.limit,
        });
        return;
      }

      const sanitizedInserts = plan.inserts.map((item) => ({
        ...item,
        image_url: sanitizeInventoryImageUrl(item.image_url),
      }));
      const {error: insertErr} = await supabase
        .from('inventory_items')
        .insert(sanitizedInserts);
      if (insertErr) {
        throw new Error(`Failed to insert inventory batch: ${insertErr.message}`);
      }
    }

    if (plan.updates.length > 0) {
      // Batch quantity updates strictly scoped to auth.orgId
      await Promise.all(
        plan.updates.map(async (item) => {
          const {error: updErr} = await supabase
            .from('inventory_items')
            .update({
              title: item.title,
              set_name: item.set_name,
              card_number: item.card_number,
              condition: item.condition,
              finish: item.finish,
              language: item.language,
              quantity: item.quantity,
              list_price: item.list_price,
              market_price: item.market_price,
              location_id: item.location_id,
              location_slot: item.location_slot,
              status: item.status,
              notes: item.notes,
              updated_at: item.updated_at,
            })
            .eq('id', item.id)
            .eq('org_id', auth.orgId);
          if (updErr) {
            throw new Error(`Failed to merge quantity for ${item.title}: ${updErr.message}`);
          }
        }),
      );
    }

    if (body.finalizeLog) {
      const log = body.finalizeLog;
      await supabase.from('activity_log').insert({
        id: crypto.randomUUID(),
        org_id: auth.orgId,
        actor_user_id: auth.userId,
        actor_label: auth.email || 'CSV Import',
        action: 'inventory.csv_imported',
        entity_type: 'inventory_item',
        entity_id: plan.inserts[0]?.id ?? plan.updates[0]?.id ?? null,
        summary: `CSV import (${log.filename}): ${log.added} added, ${log.merged} merged, ${log.skipped} skipped, ${log.errors} errors.`,
        metadata: {
          dataset: 'Inventory',
          filename: log.filename,
          totalRows: log.totalRows,
          added: log.added,
          merged: log.merged,
          skipped: log.skipped,
          errors: log.errors,
          import_batch_id: log.importBatchId ?? body.importBatchId ?? null,
          rollback: {
            created_ids: Array.isArray(log.createdIds) ? log.createdIds : [],
            previous_snapshots: Array.isArray(log.previousSnapshots) ? log.previousSnapshots : [],
          },
          problem_rows: Array.isArray(log.problemRows) ? log.problemRows.slice(0, 500) : [],
        },
        created_at: new Date().toISOString(),
      });
    }

    res.status(200).json({
      addedCount: plan.addedCount,
      mergedCount: plan.mergedCount,
      zeroedCount: plan.zeroedCount,
      createdIds: plan.inserts.map((i) => i.id),
      previousSnapshots: plan.previousSnapshots,
    });
  } catch (err) {
    reportError(err, 'api/inventory/import-commit', {
      orgId: auth.orgId,
      rowCount: sanitizedRows.length,
    });
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Inventory import commit failed.',
    });
  }
}

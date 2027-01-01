import type {Request, Response} from 'express';
import {checkOrgInventoryLimit} from '../../src/lib/billing/serverQuota';
import {
  planInventoryImportBatch,
  type DuplicateImportMode,
  type InventoryQuantityMode,
  type InventoryRollbackSnapshot,
  type MappedCsvImportRow,
} from '../../src/lib/inventory/csvImporter';
import {normalizeInventoryItemForWrite} from '../../src/lib/inventory/normalize';
import {
  getServiceSupabase,
  resolveAuthenticatedOrg,
} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {sanitizeInventoryImageUrl} from '../../src/lib/workspaceDb';
import type {InventoryItem, Organization, StorageLocation} from '../../src/types/domain';

interface CommitRequestBody {
  rows?: MappedCsvImportRow[];
  duplicateMode?: DuplicateImportMode;
  quantityMode?: InventoryQuantityMode;
  locationMode?: 'csv' | 'single';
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
  const locationMode = body.locationMode === 'single' ? 'single' : 'csv';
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
    const needsExistingLookup =
      (duplicateMode === 'merge' ||
        quantityMode !== 'add' ||
        sanitizedRows.some((r) => Boolean(r.deckledger_id))) &&
      sanitizedRows.length > 0;

    let existingItemsQuery = needsExistingLookup
      ? supabase
          .from('inventory_items')
          .select(
            'id, org_id, sku, category, title, set_name, card_number, condition, finish, language, grading_company, grade_value, quantity, is_bulk, cost_basis, purchase_cost, market_price, market_price_usd, list_price, location_id, location_slot, image_url, status, notes, tcgplayer_id, deleted_at, created_at, updated_at',
          )
          .eq('org_id', auth.orgId)
          .is('deleted_at', null)
      : null;

    if (existingItemsQuery && quantityMode !== 'full_sync') {
      const batchIds = Array.from(
        new Set(sanitizedRows.map((r) => r.deckledger_id?.trim()).filter(Boolean) as string[]),
      );
      const batchTcgIds = Array.from(
        new Set(sanitizedRows.map((r) => r.tcgplayer_id?.trim()).filter(Boolean) as string[]),
      );
      const batchTitles = Array.from(
        new Set(sanitizedRows.map((r) => r.title.trim()).filter(Boolean)),
      );
      const orClauses: string[] = [];
      if (batchIds.length > 0) {
        orClauses.push(`id.in.(${batchIds.map((v) => `"${v.replace(/"/g, '')}"`).join(',')})`);
      }
      if (batchTcgIds.length > 0) {
        orClauses.push(
          `tcgplayer_id.in.(${batchTcgIds.map((v) => `"${v.replace(/"/g, '')}"`).join(',')})`,
        );
      }
      if (batchTitles.length > 0) {
        orClauses.push(
          `title.in.(${batchTitles.map((v) => `"${v.replace(/"/g, '\\"')}"`).join(',')})`,
        );
      }
      if (orClauses.length > 0) {
        existingItemsQuery = existingItemsQuery.or(orClauses.join(','));
      }
    }

    const [orgRes, locRes, existingRes] = await Promise.all([
      supabase.from('organizations').select('*').eq('id', auth.orgId).single(),
      supabase
        .from('storage_locations')
        .select('*')
        .eq('org_id', auth.orgId),
      existingItemsQuery ?? Promise.resolve({data: [] as InventoryItem[], error: null}),
    ]);

    if (orgRes.error || !orgRes.data) {
      res.status(404).json({error: 'Organization not found'});
      return;
    }

    const organization = orgRes.data as Organization;
    const locations = [...((locRes.data ?? []) as StorageLocation[])];
    const existingItems = (existingRes.data ?? []) as InventoryItem[];

    // Preserve CSV locations: create missing storage locations before planning rows.
    if (locationMode !== 'single') {
      const knownNames = new Set(locations.map((loc) => loc.name.trim().toLowerCase()));
      const missingNames: string[] = [];
      for (const row of sanitizedRows) {
        const name = (row.location_name ?? '').trim();
        if (!name) continue;
        const key = name.toLowerCase();
        if (!knownNames.has(key)) {
          knownNames.add(key);
          missingNames.push(name);
        }
      }
      if (missingNames.length > 0) {
        const nowIso = new Date().toISOString();
        const createdLocations: StorageLocation[] = missingNames.map((name, index) => {
          const prefix = name
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '')
            .slice(0, 4) || `LOC${index + 1}`;
          return {
            id: crypto.randomUUID(),
            org_id: auth.orgId,
            name,
            prefix,
            zone: 'Imported',
            max_capacity: 500,
            last_sequence_num: 0,
            next_prefix: null,
            is_active: true,
            created_at: nowIso,
            updated_at: nowIso,
          } as StorageLocation;
        });
        const {error: createLocErr} = await supabase.from('storage_locations').insert(createdLocations);
        if (createLocErr) {
          console.warn(`[import-commit] Could not auto-create CSV locations: ${createLocErr.message}`);
        } else {
          locations.push(...createdLocations);
        }
      }
    }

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
          const normalized = normalizeInventoryItemForWrite(item);
          const {error: updErr} = await supabase
            .from('inventory_items')
            .update({
              title: normalized.title,
              card_name: normalized.card_name,
              set_name: normalized.set_name,
              card_number: normalized.card_number,
              collector_number: normalized.collector_number,
              condition: normalized.condition,
              finish: normalized.finish,
              language: normalized.language,
              quantity: normalized.quantity,
              list_price: normalized.list_price,
              market_price: normalized.market_price,
              location_id: normalized.location_id,
              location_slot: normalized.location_slot,
              status: normalized.status,
              notes: normalized.notes,
              updated_at: normalized.updated_at,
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

import type {Request, Response} from 'express';
import type {MappedSalesCsvRow} from '../../src/lib/inventory/csvImporter';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';

async function resolveAuthenticatedOrg(
  req: Request,
  supabase: NonNullable<ReturnType<typeof getServiceSupabase>>,
): Promise<
  {ok: true; orgId: string; userId: string; email: string | null} | {ok: false; status: number; error: string}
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

interface SalesImportBody {
  rows?: MappedSalesCsvRow[];
  finalizeLog?: {
    filename: string;
    totalRows: number;
    added: number;
    merged: number;
    skipped: number;
    errors: number;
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

  const body = (req.body ?? {}) as SalesImportBody;
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 250) : [];

  const validRows = rows.filter((r) => {
    if (!r || typeof r.external_order_id !== 'string' || !r.external_order_id.trim()) return false;
    if (typeof r.item_title !== 'string' || !r.item_title.trim()) return false;
    if (!Number.isFinite(r.quantity) || r.quantity < 1) return false;
    if (!Number.isFinite(r.gross_price) || r.gross_price < 0) return false;
    if (r.fee_amount !== null && (!Number.isFinite(r.fee_amount) || r.fee_amount < 0)) return false;
    if (!Number.isFinite(r.shipping_amount) || r.shipping_amount < 0) return false;
    const d = new Date(r.ordered_at);
    if (Number.isNaN(d.getTime())) return false;
    return true;
  });

  try {
    let addedCount = 0;
    let mergedCount = 0;

    if (validRows.length > 0) {
      const nowIso = new Date().toISOString();
      // Group rows by (platform, external_order_id)
      const grouped = new Map<string, MappedSalesCsvRow[]>();
      for (const r of validRows) {
        const key = `${r.platform}::${r.external_order_id.trim()}`;
        const list = grouped.get(key) ?? [];
        list.push(r);
        grouped.set(key, list);
      }

      const extIds = Array.from(new Set(validRows.map((r) => r.external_order_id.trim())));
      const skusToMatch = Array.from(
        new Set(validRows.map((r) => r.external_sku?.trim()).filter(Boolean)),
      );

      const [{data: existingOrders}, {data: matchedInvByTcg}, {data: matchedInvBySku}] =
        await Promise.all([
          supabase
            .from('orders')
            .select('id, platform, external_order_id')
            .eq('org_id', auth.orgId)
            .in('external_order_id', extIds),
          skusToMatch.length > 0
            ? supabase
                .from('inventory_items')
                .select('id, tcgplayer_id, sku')
                .eq('org_id', auth.orgId)
                .in('tcgplayer_id', skusToMatch)
            : Promise.resolve({data: []}),
          skusToMatch.length > 0
            ? supabase
                .from('inventory_items')
                .select('id, tcgplayer_id, sku')
                .eq('org_id', auth.orgId)
                .in('sku', skusToMatch)
            : Promise.resolve({data: []}),
        ]);

      const invIdBySku = new Map<string, string>();
      for (const inv of [...(matchedInvByTcg ?? []), ...(matchedInvBySku ?? [])]) {
        const row = inv as {id: string; tcgplayer_id?: string | null; sku: string};
        if (row.tcgplayer_id) invIdBySku.set(row.tcgplayer_id.trim(), row.id);
        if (row.sku) invIdBySku.set(row.sku.trim(), row.id);
      }

      const existingMap = new Map<string, string>();
      for (const eo of existingOrders ?? []) {
        const row = eo as {id: string; platform: string; external_order_id: string};
        existingMap.set(`${row.platform}::${row.external_order_id}`, row.id);
      }

      const orderUpserts: Array<Record<string, unknown>> = [];
      const orderItemsInserts: Array<Record<string, unknown>> = [];

      for (const [key, groupRows] of grouped.entries()) {
        const first = groupRows[0];
        const existingId = existingMap.get(key);
        const orderId = existingId ?? crypto.randomUUID();
        if (existingId) {
          mergedCount += groupRows.length;
        } else {
          addedCount += groupRows.length;
        }

        const subtotal = groupRows.reduce((sum, r) => sum + r.gross_price, 0);
        const feeAmount = groupRows.reduce((sum, r) => sum + (r.fee_amount ?? 0), 0);
        const shippingAmount = groupRows.reduce((sum, r) => sum + r.shipping_amount, 0);
        const weightOz = groupRows.reduce((sum, r) => sum + (r.weight_oz ?? 0), 0);
        const totalAmount = subtotal + shippingAmount;

        orderUpserts.push({
          id: orderId,
          org_id: auth.orgId,
          platform: first.platform,
          external_order_id: first.external_order_id.trim(),
          buyer_name: first.buyer_name || 'CSV Import',
          status: first.status,
          subtotal,
          value_of_products: subtotal,
          shipping_amount: shippingAmount,
          shipping_collected: shippingAmount,
          fee_amount: feeAmount,
          total_amount: totalAmount,
          product_weight_oz: weightOz > 0 ? weightOz : null,
          currency: first.currency,
          ordered_at: first.ordered_at,
          updated_at: nowIso,
        });

        for (const r of groupRows) {
          const skuVal = r.external_sku?.trim() || r.set_number || `CSV-${r.rowNumber}`;
          const matchedInvId = r.external_sku?.trim()
            ? invIdBySku.get(r.external_sku.trim()) ?? null
            : null;
          orderItemsInserts.push({
            id: crypto.randomUUID(),
            org_id: auth.orgId,
            order_id: orderId,
            inventory_item_id: matchedInvId,
            sku: skuVal,
            title: r.item_title.trim(),
            quantity: Math.floor(r.quantity),
            unit_price: r.unit_price,
            created_at: nowIso,
          });
        }
      }

      if (orderUpserts.length > 0) {
        const {error: orderErr} = await supabase
          .from('orders')
          .upsert(orderUpserts, {onConflict: 'org_id,platform,external_order_id'});
        if (orderErr) {
          throw new Error(`Failed to upsert orders: ${orderErr.message}`);
        }
      }

      if (orderItemsInserts.length > 0) {
        const {error: itemErr} = await supabase.from('order_items').insert(orderItemsInserts);
        if (itemErr) {
          throw new Error(`Failed to insert order items: ${itemErr.message}`);
        }
      }
    }

    if (body.finalizeLog) {
      const log = body.finalizeLog;
      await supabase.from('activity_log').insert({
        id: crypto.randomUUID(),
        org_id: auth.orgId,
        actor_user_id: auth.userId,
        actor_label: auth.email || 'CSV Import',
        action: 'sales.csv_imported',
        entity_type: 'order',
        entity_id: null,
        summary: `Sales CSV import (${log.filename}): ${log.added} added, ${log.merged} merged, ${log.skipped} skipped, ${log.errors} errors.`,
        metadata: {
          dataset: 'Sales',
          filename: log.filename,
          totalRows: log.totalRows,
          added: log.added,
          merged: log.merged,
          skipped: log.skipped,
          errors: log.errors,
          problem_rows: Array.isArray(log.problemRows) ? log.problemRows.slice(0, 500) : [],
        },
        created_at: new Date().toISOString(),
      });
    }

    res.status(200).json({addedCount, mergedCount});
  } catch (err) {
    reportError(err, 'api/csv/import-sales', {
      orgId: auth.orgId,
      rowCount: validRows.length,
    });
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Sales CSV import failed.',
    });
  }
}

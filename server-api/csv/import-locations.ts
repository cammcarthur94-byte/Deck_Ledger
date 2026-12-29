import type {Request, Response} from 'express';
import type {MappedLocationCsvRow} from '../../src/lib/inventory/csvImporter';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import type {StorageLocation} from '../../src/types/domain';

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

interface LocationsImportBody {
  rows?: MappedLocationCsvRow[];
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

  const body = (req.body ?? {}) as LocationsImportBody;
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 250) : [];
  const validRows = rows.filter(
    (r) =>
      r &&
      typeof r.name === 'string' &&
      r.name.trim().length > 0 &&
      typeof r.prefix === 'string' &&
      r.prefix.trim().length > 0 &&
      Number.isFinite(r.max_capacity) &&
      r.max_capacity >= 1,
  );

  try {
    let addedCount = 0;
    let mergedCount = 0;

    if (validRows.length > 0) {
      const {data: existingLocs, error: fetchErr} = await supabase
        .from('storage_locations')
        .select('*')
        .eq('org_id', auth.orgId);

      if (fetchErr) {
        throw new Error(`Failed to fetch storage locations: ${fetchErr.message}`);
      }

      const existingList = (existingLocs ?? []) as StorageLocation[];
      const byPrefix = new Map<string, StorageLocation>();
      const byName = new Map<string, StorageLocation>();
      for (const loc of existingList) {
        byPrefix.set(loc.prefix.trim().toUpperCase(), loc);
        byName.set(loc.name.trim().toLowerCase(), loc);
      }

      const nowIso = new Date().toISOString();
      const inserts: Array<Record<string, unknown>> = [];
      const updates: Array<{id: string; payload: Record<string, unknown>}> = [];

      for (const r of validRows) {
        const cleanPrefix = r.prefix.trim().toUpperCase();
        const cleanName = r.name.trim();
        const matched = byPrefix.get(cleanPrefix) ?? byName.get(cleanName.toLowerCase());

        if (matched) {
          updates.push({
            id: matched.id,
            payload: {
              name: cleanName,
              zone: r.zone.trim() || matched.zone,
              max_capacity: Math.floor(r.max_capacity),
              is_active: Boolean(r.is_active),
              updated_at: nowIso,
            },
          });
          mergedCount += 1;
        } else {
          const newLoc = {
            id: crypto.randomUUID(),
            org_id: auth.orgId,
            name: cleanName,
            prefix: cleanPrefix,
            zone: r.zone.trim() || 'Main',
            max_capacity: Math.floor(r.max_capacity),
            last_sequence_num: 0,
            next_prefix: null,
            is_active: Boolean(r.is_active),
            created_at: nowIso,
            updated_at: nowIso,
          };
          inserts.push(newLoc);
          byPrefix.set(cleanPrefix, newLoc as unknown as StorageLocation);
          byName.set(cleanName.toLowerCase(), newLoc as unknown as StorageLocation);
          addedCount += 1;
        }
      }

      if (inserts.length > 0) {
        const {error: insErr} = await supabase.from('storage_locations').insert(inserts);
        if (insErr) {
          throw new Error(`Failed to insert locations: ${insErr.message}`);
        }
      }

      if (updates.length > 0) {
        await Promise.all(
          updates.map(async (u) => {
            const {error: updErr} = await supabase
              .from('storage_locations')
              .update(u.payload)
              .eq('id', u.id)
              .eq('org_id', auth.orgId);
            if (updErr) {
              throw new Error(`Failed to update location: ${updErr.message}`);
            }
          }),
        );
      }
    }

    if (body.finalizeLog) {
      const log = body.finalizeLog;
      await supabase.from('activity_log').insert({
        id: crypto.randomUUID(),
        org_id: auth.orgId,
        actor_user_id: auth.userId,
        actor_label: auth.email || 'CSV Import',
        action: 'locations.csv_imported',
        entity_type: 'storage_location',
        entity_id: null,
        summary: `Locations CSV import (${log.filename}): ${log.added} added, ${log.merged} updated, ${log.skipped} skipped, ${log.errors} errors.`,
        metadata: {
          dataset: 'Locations',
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
    reportError(err, 'api/csv/import-locations', {
      orgId: auth.orgId,
      rowCount: validRows.length,
    });
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Locations CSV import failed.',
    });
  }
}

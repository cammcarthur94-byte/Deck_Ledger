import type {Request, Response} from 'express';
import {
  authorizeOrgMemberRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import {
  summarizeScanCorrections,
  type ScanCorrectionRecord,
} from '../../src/lib/scanning/scanCorrections';

export function escapeCsv(val: unknown): string {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'GET') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const orgId =
    typeof req.query?.orgId === 'string' && req.query.orgId.trim()
      ? req.query.orgId.trim()
      : null;

  if (!orgId) {
    res.status(400).json({error: 'orgId query parameter is required.'});
    return;
  }

  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(200).json({
      summary: {total: 0, byErrorType: {}, byGame: {}},
      corrections: [],
    });
    return;
  }

  const auth = await authorizeOrgMemberRequest({
    supabase,
    authHeader: req.headers?.authorization,
    orgId,
  });
  if (!auth.ok) {
    res.status(auth.status).json({error: auth.error});
    return;
  }

  const format =
    typeof req.query?.format === 'string' && req.query.format.toLowerCase() === 'csv'
      ? 'csv'
      : 'json';
  const gameFilter =
    typeof req.query?.game === 'string' && req.query.game.trim()
      ? req.query.game.trim()
      : null;

  let query = supabase
    .from('scan_corrections')
    .select('*')
    .eq('workspace_id', orgId)
    .order('created_at', {ascending: false})
    .limit(500);

  if (gameFilter) {
    query = query.eq('game', gameFilter);
  }

  const {data, error} = await query;
  if (error) {
    res.status(500).json({error: `Failed to export scan_corrections: ${error.message}`});
    return;
  }

  const rows = (data ?? []) as ScanCorrectionRecord[];
  const summary = summarizeScanCorrections(rows);

  if (format === 'csv') {
    const header = [
      'id',
      'scan_item_id',
      'game',
      'error_types',
      'ai_prediction',
      'corrected_values',
      'image_url',
      'bottom_strip_url',
      'created_at',
    ].join(',');
    const lines = rows.map((r) =>
      [
        escapeCsv(r.id),
        escapeCsv(r.scan_item_id ?? ''),
        escapeCsv(r.game),
        escapeCsv((r.error_types ?? []).join('|')),
        escapeCsv(JSON.stringify(r.ai_prediction ?? {})),
        escapeCsv(JSON.stringify(r.corrected_values ?? {})),
        escapeCsv(r.image_url ?? ''),
        escapeCsv(r.bottom_strip_url ?? ''),
        escapeCsv(r.created_at),
      ].join(','),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="scan_corrections.csv"');
    res.status(200).send([header, ...lines].join('\n'));
    return;
  }

  res.status(200).json({
    summary,
    corrections: rows,
  });
}

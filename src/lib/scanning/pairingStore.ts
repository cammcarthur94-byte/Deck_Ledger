import type {SupabaseClient} from '@supabase/supabase-js';
import {
  generatePairingCredentials,
  type MobilePairingSessionRecord,
  type PairingSessionStatus,
} from '@/src/lib/scanning/pairing';
import type {ScanItem} from '@/src/types/domain';

// In-memory store for local dev / unit tests when Supabase service_role is absent
const inMemoryPairingByToken = new Map<string, MobilePairingSessionRecord>();
const inMemoryBatchItems = new Map<string, ScanItem[]>();

export function resetPairingStoreForTest(): void {
  inMemoryPairingByToken.clear();
  inMemoryBatchItems.clear();
}

export async function createPairingSession(params: {
  orgId: string;
  batchId: string;
  supabase?: SupabaseClient | null;
  ttlHours?: number;
}): Promise<MobilePairingSessionRecord> {
  const {pairingToken, shortCode} = generatePairingCredentials();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (params.ttlHours ?? 24) * 60 * 60 * 1000);
  const record: MobilePairingSessionRecord = {
    id: crypto.randomUUID(),
    org_id: params.orgId,
    batch_id: params.batchId,
    pairing_token: pairingToken,
    short_code: shortCode,
    expires_at: expiresAt.toISOString(),
    status: 'active',
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };

  if (params.supabase) {
    const {data, error} = await params.supabase
      .from('mobile_pairing_sessions')
      .insert({
        id: record.id,
        org_id: record.org_id,
        batch_id: record.batch_id,
        pairing_token: record.pairing_token,
        short_code: record.short_code,
        expires_at: record.expires_at,
        status: record.status,
      })
      .select('*')
      .single();

    if (error) {
      throw new Error(`Could not create pairing session: ${error.message}`);
    }
    return data as MobilePairingSessionRecord;
  }

  inMemoryPairingByToken.set(record.pairing_token, record);
  return record;
}

export async function validatePairingCredential(params: {
  token?: string | null;
  shortCode?: string | null;
  supabase?: SupabaseClient | null;
  nowMs?: number;
}): Promise<
  | {ok: true; session: MobilePairingSessionRecord}
  | {ok: false; status: 400 | 401 | 404; error: string}
> {
  const token = params.token?.trim() || '';
  const shortCode = params.shortCode?.trim() || '';
  if (!token && !shortCode) {
    return {ok: false, status: 400, error: 'Provide a pairing token or 6-digit code.'};
  }

  let found: MobilePairingSessionRecord | null = null;
  if (params.supabase) {
    const query = params.supabase.from('mobile_pairing_sessions').select('*');
    const {data, error} = token
      ? await query.eq('pairing_token', token).maybeSingle()
      : await query
          .eq('short_code', shortCode)
          .neq('status', 'ended')
          .order('created_at', {ascending: false})
          .limit(1)
          .maybeSingle();

    if (error) {
      return {ok: false, status: 401, error: 'Could not validate pairing session.'};
    }
    found = (data as MobilePairingSessionRecord | null) ?? null;
  } else {
    for (const rec of inMemoryPairingByToken.values()) {
      if (token && rec.pairing_token === token) {
        found = rec;
        break;
      }
      if (!token && shortCode && rec.short_code === shortCode && rec.status !== 'ended') {
        found = rec;
        break;
      }
    }
  }

  if (!found) {
    return {ok: false, status: 404, error: 'Pairing code not found. Generate a new QR code on desktop.'};
  }

  const nowMs = params.nowMs ?? Date.now();
  if (found.status === 'ended') {
    return {ok: false, status: 401, error: 'This scan session has already ended.'};
  }
  if (Date.parse(found.expires_at) <= nowMs) {
    return {ok: false, status: 401, error: 'This pairing link has expired. Generate a fresh code on desktop.'};
  }

  return {ok: true, session: found};
}

export async function updatePairingSessionStatus(params: {
  pairingToken: string;
  status: PairingSessionStatus;
  supabase?: SupabaseClient | null;
}): Promise<MobilePairingSessionRecord | null> {
  const nowIso = new Date().toISOString();
  if (params.supabase) {
    const {data, error} = await params.supabase
      .from('mobile_pairing_sessions')
      .update({status: params.status, updated_at: nowIso})
      .eq('pairing_token', params.pairingToken)
      .select('*')
      .maybeSingle();
    if (error) {
      throw new Error(`Failed to update pairing status: ${error.message}`);
    }
    return (data as MobilePairingSessionRecord | null) ?? null;
  }

  const rec = inMemoryPairingByToken.get(params.pairingToken);
  if (!rec) return null;
  rec.status = params.status;
  rec.updated_at = nowIso;
  return rec;
}

export function upsertInMemoryBatchScanItem(batchId: string, item: ScanItem): void {
  const list = inMemoryBatchItems.get(batchId) ?? [];
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx >= 0) {
    list[idx] = item;
  } else {
    list.unshift(item);
  }
  inMemoryBatchItems.set(batchId, list.slice(0, 200));
}

export const PAIRING_SCAN_ITEMS_LIST_COLUMNS =
  'id,org_id,session_id,batch_id,inventory_item_id,assigned_bin_id,category,title,set_name,card_number,condition,confidence,estimated_price,status,diagnostic_reason,raw_ai_payload,image_url,created_at,updated_at';

export async function listBatchScanItems(params: {
  batchId: string;
  supabase?: SupabaseClient | null;
}): Promise<ScanItem[]> {
  if (params.supabase) {
    const primary = await params.supabase
      .from('scan_items')
      .select(PAIRING_SCAN_ITEMS_LIST_COLUMNS)
      .or(`batch_id.eq.${params.batchId},session_id.eq.${params.batchId}`)
      .order('created_at', {ascending: false});
    let rows = (primary.data ?? []) as Array<Record<string, unknown>>;
    let error = primary.error;
    if (error && /batch_id/i.test(error.message)) {
      const fallback = await params.supabase
        .from('scan_items')
        .select(
          'id,org_id,session_id,inventory_item_id,assigned_bin_id,category,title,set_name,card_number,condition,confidence,estimated_price,status,raw_ai_payload,image_url,created_at,updated_at',
        )
        .eq('session_id', params.batchId)
        .order('created_at', {ascending: false});
      rows = (fallback.data ?? []) as Array<Record<string, unknown>>;
      error = fallback.error;
    }
    if (error) {
      throw new Error(`Could not load batch scan items: ${error.message}`);
    }
    return rows.map((row) => {
      const rawUrl = typeof row.image_url === 'string' ? row.image_url.trim() : '';
      const safeUrl = rawUrl && !/^data:/i.test(rawUrl) ? rawUrl : null;
      return {
        ...row,
        image_url: safeUrl,
      };
    }) as ScanItem[];
  }
  return inMemoryBatchItems.get(params.batchId) ?? [];
}

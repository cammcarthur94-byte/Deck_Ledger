import {createHash, randomUUID} from 'crypto';
import type {Request, Response} from 'express';
import {GeminiScannerError, runCardScan} from '../../src/lib/gemini/server';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {parseScanImageInput} from '../../src/lib/scanning/cropRegions';
import {validateScanPayload} from '../../src/lib/scanning/requestValidation';
import {
  evaluateSorterRouting,
  type SorterScanHardwareResponse,
} from '../../src/lib/sorter/bridge';
import type {SiftBin, SiftRule} from '../../src/types/domain';

interface SorterDeviceRow {
  id: string;
  org_id: string;
  name: string;
  token_hash: string;
  is_active: boolean;
  default_session_id: string | null;
}

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header !== 'string') {
    return '';
  }
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() ?? '';
}

export function hashSorterDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const bearerToken = extractBearerToken(req);
  if (!bearerToken) {
    res.status(401).json({error: 'Authorization: Bearer <device_token> is required.'});
    return;
  }

  const parsedInput = parseScanImageInput(req.body);
  if (!parsedInput.ok) {
    res.status(parsedInput.status).json({error: parsedInput.error});
    return;
  }

  const validated = validateScanPayload(parsedInput.data);
  if (!validated.ok) {
    res.status(validated.status).json({error: validated.error});
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const requestedSessionId =
    typeof body.sessionId === 'string' && body.sessionId.trim().length > 0
      ? body.sessionId.trim()
      : null;

  const tokenHash = hashSorterDeviceToken(bearerToken);
  const adminClient = getServiceSupabase();

  // Live Supabase mode: authenticate device token against sorter_devices.token_hash and is_active = true
  if (adminClient) {
    const {data: deviceData, error: deviceErr} = await adminClient
      .from('sorter_devices')
      .select('id, org_id, name, token_hash, is_active, default_session_id')
      .eq('token_hash', tokenHash)
      .eq('is_active', true)
      .single();

    if (deviceErr || !deviceData) {
      res.status(401).json({error: 'Invalid or inactive sorter device token.'});
      return;
    }

    const device = deviceData as SorterDeviceRow;
    const orgId = device.org_id;
    const nowIso = new Date().toISOString();

    // Resolve target scan session strictly inside this org
    let targetSessionId = requestedSessionId ?? device.default_session_id;
    if (targetSessionId) {
      const {data: sessionRow} = await adminClient
        .from('scan_sessions')
        .select('id, total_scanned')
        .eq('id', targetSessionId)
        .eq('org_id', orgId)
        .single();
      if (!sessionRow) {
        targetSessionId = null;
      }
    }

    if (!targetSessionId) {
      const {data: activeSessions} = await adminClient
        .from('scan_sessions')
        .select('id, total_scanned')
        .eq('org_id', orgId)
        .eq('is_active', true)
        .order('created_at', {ascending: false})
        .limit(1);

      if (activeSessions && activeSessions.length > 0) {
        targetSessionId = String((activeSessions[0] as {id: string}).id);
      } else {
        const {data: createdSession, error: createSessionErr} = await adminClient
          .from('scan_sessions')
          .insert({
            org_id: orgId,
            name: `${device.name} Live Session`,
            mode: 'scan_and_sift',
            is_active: true,
            total_scanned: 0,
          })
          .select('id')
          .single();
        if (createSessionErr || !createdSession) {
          res.status(500).json({error: 'Failed to resolve active scan session for sorter device.'});
          return;
        }
        targetSessionId = String((createdSession as {id: string}).id);
      }
    }

    // Load org's sift_bins and active sift_rules
    const [binsRes, rulesRes] = await Promise.all([
      adminClient
        .from('sift_bins')
        .select('*')
        .eq('org_id', orgId)
        .order('sort_order', {ascending: true}),
      adminClient
        .from('sift_rules')
        .select('*')
        .eq('org_id', orgId)
        .eq('is_active', true)
        .order('priority', {ascending: true}),
    ]);

    const bins = (binsRes.data ?? []) as SiftBin[];
    const rules = (rulesRes.data ?? []) as SiftRule[];

    try {
      const scanResult = await runCardScan({
        crops: validated.data.crops,
        isComposite: validated.data.isComposite,
        includedRegions: validated.data.includedRegions,
        catalogFinishes: validated.data.catalogFinishes,
      });

      const scanItemId = randomUUID();
      const hardwareDecision = evaluateSorterRouting({
        scanItemId,
        scan: scanResult,
        rules,
        bins,
      });

      // Persist scan_item so desktop /scanning updates live via Supabase Realtime
      const insertPayload = {
        id: scanItemId,
        org_id: orgId,
        session_id: targetSessionId,
        assigned_bin_id: hardwareDecision.binId,
        category: hardwareDecision.card.game ?? 'Unknown',
        title: hardwareDecision.card.name,
        set_name: hardwareDecision.card.setName ?? '',
        card_number: hardwareDecision.card.collectorNumber ?? '',
        condition: hardwareDecision.card.condition,
        confidence: scanResult.confidence,
        estimated_price: scanResult.marketPrice ?? 0,
        status: hardwareDecision.needsReview ? 'manual_review' : 'pending',
        raw_ai_payload: {
          ...scanResult,
          sorterDeviceId: device.id,
          sorterDeviceName: device.name,
          sorterBinCode: hardwareDecision.binCode,
          sorterReasons: hardwareDecision.reasons,
        },
      };

      const {error: insertErr} = await adminClient.from('scan_items').insert(insertPayload);
      if (insertErr) {
        res.status(500).json({error: `Failed to store scanned card: ${insertErr.message}`});
        return;
      }

      // Increment session total_scanned and update sorter_devices.last_seen_at
      const {data: currentSess} = await adminClient
        .from('scan_sessions')
        .select('total_scanned')
        .eq('id', targetSessionId)
        .eq('org_id', orgId)
        .single();
      const nextCount = Number((currentSess as {total_scanned?: number} | null)?.total_scanned ?? 0) + 1;

      await Promise.all([
        adminClient
          .from('scan_sessions')
          .update({total_scanned: nextCount, updated_at: nowIso})
          .eq('id', targetSessionId)
          .eq('org_id', orgId),
        adminClient
          .from('sorter_devices')
          .update({last_seen_at: nowIso})
          .eq('id', device.id)
          .eq('org_id', orgId),
      ]);

      res.status(200).json(buildCompactHardwareJson(hardwareDecision));
      return;
    } catch (err) {
      if (err instanceof GeminiScannerError) {
        res.status(err.status).json({error: err.message});
        return;
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Sorter card scan failed.',
      });
      return;
    }
  }

  // Offline demo fallback (Supabase unconfigured): still runs live Gemini vision when GEMINI_API_KEY is present
  if (!bearerToken.startsWith('dl_srt_')) {
    res.status(401).json({error: 'Invalid sorter device token format.'});
    return;
  }

  const demoBins = Array.isArray(body.bins) && body.bins.length > 0
    ? (body.bins as SiftBin[])
    : defaultFallbackBins();
  const demoRules = Array.isArray(body.rules) ? (body.rules as SiftRule[]) : [];

  try {
    const scanResult = await runCardScan({
      crops: validated.data.crops,
      isComposite: validated.data.isComposite,
      includedRegions: validated.data.includedRegions,
      catalogFinishes: validated.data.catalogFinishes,
    });

    const scanItemId = randomUUID();
    const hardwareDecision = evaluateSorterRouting({
      scanItemId,
      scan: scanResult,
      rules: demoRules,
      bins: demoBins,
    });

    res.status(200).json(buildCompactHardwareJson(hardwareDecision));
  } catch (err) {
    if (err instanceof GeminiScannerError) {
      res.status(err.status).json({error: err.message});
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Sorter card scan failed.',
    });
  }
}

function buildCompactHardwareJson(decision: SorterScanHardwareResponse) {
  return {
    ok: decision.ok,
    scanItemId: decision.scanItemId,
    binId: decision.binId,
    binCode: decision.binCode,
    binName: decision.binName,
    confidence: decision.confidence,
    needsReview: decision.needsReview,
    reasons: decision.reasons,
    card: {
      game: decision.card.game,
      name: decision.card.name,
      setName: decision.card.setName,
      setCode: decision.card.setCode,
      collectorNumber: decision.card.collectorNumber,
      rarity: decision.card.rarity,
      finish: decision.card.finish,
      condition: decision.card.condition,
      imageQuality: decision.card.imageQuality,
    },
  };
}

function defaultFallbackBins(): SiftBin[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'bin-rev',
      org_id: 'demo',
      rule_set_id: null,
      name: 'Manual Review',
      bin_code: 'REV-01',
      sorter_bin_code: 'BIN_MANUAL',
      destination_location_id: null,
      is_system_locked: true,
      sort_order: 0,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'bin-hv',
      org_id: 'demo',
      rule_set_id: null,
      name: 'High-Value Showcase',
      bin_code: 'HV-01',
      sorter_bin_code: 'BIN_1',
      destination_location_id: null,
      is_system_locked: false,
      sort_order: 1,
      created_at: now,
      updated_at: now,
    },
  ];
}

import {createHash} from 'crypto';
import {createClient} from '@supabase/supabase-js';
import type {Request, Response} from 'express';
import {
  consumeOrgScanQuota,
  refundOrgScanQuota,
} from '../../src/lib/billing/serverQuota';
import {GeminiScannerError, runCardScan} from '../../src/lib/gemini/server';
import {reportError} from '../../src/lib/observability/reportError';
import {DEFAULT_CROP_MODE} from '../../src/lib/scanning/cropRegions';
import {validateScanPayload} from '../../src/lib/scanning/requestValidation';
import {
  checkDuplicateScanInMemory,
  computeImageContentHash,
  recordCompletedScanInMemory,
} from '../../src/lib/scanning/scanGuardrails';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const token = typeof body.token === 'string' ? body.token.trim() : '';

  if (!sessionId || !token) {
    res.status(400).json({error: 'sessionId and mobile token are required.'});
    return;
  }

  const validation = validateScanPayload({
    mode: body.mode ?? (body.composite ? 'composite' : DEFAULT_CROP_MODE),
    composite: body.composite,
    crops: body.crops,
    catalogFinishes: body.catalogFinishes,
  });

  if (!validation.ok) {
    res.status(validation.status).json({error: validation.error});
    return;
  }

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  let verifiedOrgId: string | null = null;
  let adminClient: ReturnType<typeof createClient> | null = null;

  if (supabaseUrl && serviceRoleKey) {
    adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: {persistSession: false, autoRefreshToken: false},
    });
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const {data: session, error: sessionErr} = await adminClient
      .from('scan_sessions')
      .select('id, org_id, mobile_token_hash, mobile_token_expires_at, is_active, total_scanned')
      .eq('id', sessionId)
      .single();

    if (sessionErr || !session) {
      res.status(401).json({error: 'Invalid mobile scan session.'});
      return;
    }

    const row = session as {
      id: string;
      org_id: string;
      mobile_token_hash: string | null;
      mobile_token_expires_at: string | null;
      is_active: boolean;
      total_scanned: number;
    };

    const notExpired =
      !row.mobile_token_expires_at ||
      new Date(row.mobile_token_expires_at).getTime() > Date.now();

    if (!row.is_active || row.mobile_token_hash !== tokenHash || !notExpired) {
      res.status(401).json({error: 'Mobile scan token is expired or inactive.'});
      return;
    }

    verifiedOrgId = row.org_id;
  }

  const effectiveOrgId = verifiedOrgId ?? 'mobile-demo-org';
  const idempotencyHeader = req.headers?.['idempotency-key'];
  const idempotencyKey =
    typeof idempotencyHeader === 'string'
      ? idempotencyHeader
      : typeof body.idempotencyKey === 'string'
        ? body.idempotencyKey
        : null;
  const imageHash = computeImageContentHash(
    validation.data.crops.map((c) => c.base64Data),
  );

  const dup = checkDuplicateScanInMemory<Record<string, unknown>>({
    orgId: effectiveOrgId,
    sessionId,
    imageHash,
    idempotencyKey,
  });
  if (dup.duplicate && dup.existingResult) {
    res.status(200).json({
      ...dup.existingResult,
      duplicate: true,
    });
    return;
  }

  const quota = await consumeOrgScanQuota({
    orgId: effectiveOrgId,
    supabase: adminClient,
  });
  if (!quota.allowed) {
    res.status(429).json({
      error: 'Monthly scan quota reached. Upgrade your plan or purchase a scan pack to continue.',
      remaining: 0,
      limit: quota.monthly_cap,
    });
    return;
  }
  const quotaRemaining =
    Math.max(0, quota.monthly_cap - quota.scans_used) + quota.bonus_balance;

  try {
    const result = await runCardScan({
      crops: validation.data.crops,
      isComposite: validation.data.isComposite,
      includedRegions: validation.data.includedRegions,
      catalogFinishes: validation.data.catalogFinishes,
    });

    if (adminClient && verifiedOrgId) {
      const insertPayload = {
        org_id: verifiedOrgId,
        session_id: sessionId,
        category: result.game,
        title: result.cardName,
        set_name: result.setName ?? '',
        card_number: result.collectorNumber ?? '',
        condition: result.conditionEstimate,
        confidence: result.confidence,
        estimated_price: result.marketPrice ?? 0,
        status: result.needsFinishReview || result.confidence < 0.78 ? 'manual_review' : 'pending',
        raw_ai_payload: result,
      };
      await adminClient.from('scan_items').insert(insertPayload as never);
    }

    const responsePayload = {
      ok: true,
      mode: validation.data.mode,
      cropsSent: validation.data.isComposite
        ? (validation.data.includedRegions ?? ['composite'])
        : validation.data.crops.map((c) => c.region),
      result,
      scanMeta: result.scanMeta,
      quotaRemaining,
    };

    recordCompletedScanInMemory({
      orgId: effectiveOrgId,
      sessionId,
      imageHash,
      idempotencyKey,
      result: responsePayload,
    });

    res.status(200).json(responsePayload);
  } catch (err) {
    await refundOrgScanQuota({
      orgId: effectiveOrgId,
      source: quota.source,
      supabase: adminClient,
    }).catch(() => false);
    reportError(err, 'api/mobile-scan/submit', {orgId: effectiveOrgId, sessionId});
    if (err instanceof GeminiScannerError) {
      res.status(err.status).json({error: err.message});
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Mobile scan submission failed.',
    });
  }
}

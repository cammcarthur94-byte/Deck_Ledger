import type {Request, Response} from 'express';
import {
  authorizeOrgMemberRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import type {PairingSessionStatus} from '../../src/lib/scanning/pairing';
import {
  createPairingSession,
  updatePairingSessionStatus,
  validatePairingCredential,
} from '../../src/lib/scanning/pairingStore';
import {
  checkSlidingWindowRateLimit,
  getClientIp,
  getShortCodeRateLimitPerMinute,
} from '../../src/lib/security/rateLimiter';

export default async function handler(req: Request, res: Response) {
  const supabase = getServiceSupabase();

  try {
    if (req.method === 'GET') {
      const token = typeof req.query?.token === 'string' ? req.query.token : null;
      const code = typeof req.query?.code === 'string' ? req.query.code : null;
      if (code && code.trim()) {
        const limit = getShortCodeRateLimitPerMinute();
        const rl = checkSlidingWindowRateLimit({
          key: `pair-short-code:${getClientIp(req)}`,
          maxRequests: limit,
        });
        if (!rl.allowed) {
          if (typeof res.setHeader === 'function') {
            res.setHeader('Retry-After', String(rl.retryAfterSeconds));
          }
          res.status(429).json({
            error: `Too many pairing code attempts. Please retry in ${rl.retryAfterSeconds}s.`,
            retryAfterSeconds: rl.retryAfterSeconds,
          });
          return;
        }
      }
      const result = await validatePairingCredential({token, shortCode: code, supabase});
      if (!result.ok) {
        res.status(result.status).json({error: result.error});
        return;
      }
      res.status(200).json({ok: true, session: result.session});
      return;
    }

    if (req.method === 'POST') {
      const body = (req.body ?? {}) as {orgId?: string; batchId?: string};
      const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
      const batchId = typeof body.batchId === 'string' ? body.batchId.trim() : '';
      if (!orgId || !batchId) {
        res.status(400).json({error: 'orgId and batchId are required.'});
        return;
      }
      if (supabase) {
        const auth = await authorizeOrgMemberRequest({
          supabase,
          authHeader: req.headers?.authorization,
          orgId,
        });
        if (!auth.ok) {
          res.status(auth.status).json({error: auth.error});
          return;
        }
      }
      const session = await createPairingSession({orgId, batchId, supabase});
      res.status(200).json({ok: true, session});
      return;
    }

    if (req.method === 'PATCH') {
      const body = (req.body ?? {}) as {pairingToken?: string; status?: PairingSessionStatus};
      const pairingToken =
        typeof body.pairingToken === 'string' ? body.pairingToken.trim() : '';
      const status = body.status;
      if (
        !pairingToken ||
        (status !== 'active' && status !== 'paused' && status !== 'ended')
      ) {
        res.status(400).json({error: 'Valid pairingToken and status are required.'});
        return;
      }
      const updated = await updatePairingSessionStatus({
        pairingToken,
        status,
        supabase,
      });
      if (!updated) {
        res.status(404).json({error: 'Pairing session not found.'});
        return;
      }
      res.status(200).json({ok: true, session: updated});
      return;
    }

    res.status(405).json({error: 'Method not allowed'});
  } catch (err) {
    reportError(err, 'api/scans/pair', {method: req.method});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Pairing request failed.',
    });
  }
}

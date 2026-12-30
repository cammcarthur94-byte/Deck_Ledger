import type {Request, Response} from 'express';
import type {BillingPlanId} from '../../src/lib/billing/plans';
import {checkOrgSeatLimit} from '../../src/lib/billing/serverQuota';
import {
  authorizeOrgAdminRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';

export function normalizeOrgMemberRole(raw: unknown): 'admin' | 'member' {
  if (raw === 'admin') return 'admin';
  return 'member';
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
  const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const role = normalizeOrgMemberRole(body.role);

  if (!orgId || (!userId && !email)) {
    res.status(400).json({error: 'orgId and either userId or email are required.'});
    return;
  }

  const supabase = getServiceSupabase();
  if (supabase) {
    const auth = await authorizeOrgAdminRequest({
      supabase,
      authHeader: req.headers?.authorization,
      orgId,
    });
    if (!auth.ok) {
      res.status(auth.status).json({error: auth.error});
      return;
    }
  }

  try {
    const seatCheck = await checkOrgSeatLimit({
      orgId,
      planId: typeof body.planId === 'string' ? (body.planId as BillingPlanId) : undefined,
      extraSeatsPurchased:
        typeof body.extraSeatsPurchased === 'number' ? body.extraSeatsPurchased : 0,
      currentMemberCount:
        typeof body.currentMemberCount === 'number' ? body.currentMemberCount : undefined,
      supabase,
    });

    if (!seatCheck.allowed) {
      res.status(403).json({
        code: seatCheck.code,
        error: seatCheck.error,
        currentSeats: seatCheck.currentSeats,
        maxSeats: seatCheck.maxSeats,
        extraSeatMonthlyUsd: seatCheck.extraSeatMonthlyUsd,
      });
      return;
    }

    if (supabase && userId) {
      const {error: insertErr} = await supabase.from('org_members').insert({
        org_id: orgId,
        user_id: userId,
        role,
      });
      if (insertErr) {
        res.status(400).json({error: insertErr.message});
        return;
      }
    }

    res.status(200).json({
      ok: true,
      orgId,
      role,
      currentSeats: seatCheck.currentSeats + 1,
      maxSeats: seatCheck.maxSeats,
    });
  } catch (err) {
    reportError(err, 'api/org/members', {orgId});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to add organization member.',
    });
  }
}

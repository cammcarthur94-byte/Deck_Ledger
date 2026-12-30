import type {Request, Response} from 'express';
import {
  authorizeOrgAdminRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import {
  evaluateRepricingRules,
  type RepricingCandidate,
} from '../../src/lib/repricingEngine';
import type {InventoryItem, PriceRule} from '../../src/types/domain';

export interface EvaluateOrgRepricingResult {
  orgId: string;
  dryRun: boolean;
  evaluatedItems: number;
  activeRules: number;
  queuedCount: number;
  autoAppliedCount: number;
  skippedIneligible: number;
  skippedCooldown: number;
  skippedMinDelta: number;
  candidates: RepricingCandidate[];
}

export async function evaluateOrgRepricingRules(params: {
  supabase: NonNullable<ReturnType<typeof getServiceSupabase>>;
  orgId: string;
  dryRun?: boolean;
}): Promise<EvaluateOrgRepricingResult> {
  const {supabase, orgId, dryRun = false} = params;

  const [{data: rulesData, error: rulesErr}, {data: itemsData, error: itemsErr}] =
    await Promise.all([
      supabase
        .from('price_rules')
        .select('*')
        .eq('org_id', orgId)
        .eq('is_active', true)
        .order('priority', {ascending: true}),
      supabase
        .from('inventory_items')
        .select('*')
        .eq('org_id', orgId)
        .is('deleted_at', null),
    ]);

  if (rulesErr) throw rulesErr;
  if (itemsErr) throw itemsErr;

  const rules = (rulesData ?? []) as PriceRule[];
  const items = (itemsData ?? []) as InventoryItem[];

  const evalSummary = evaluateRepricingRules({items, rules});

  let queuedCount = 0;
  let autoAppliedCount = 0;

  if (!dryRun && evalSummary.candidates.length > 0) {
    const queueCandidates = evalSummary.candidates.filter(
      (c) => c.effectiveApprovalMode === 'queue',
    );
    const autoCandidates = evalSummary.candidates.filter(
      (c) => c.effectiveApprovalMode === 'auto',
    );

    if (queueCandidates.length > 0) {
      for (const c of queueCandidates) {
        const {data: existingPending} = await supabase
          .from('pending_price_changes')
          .select('id')
          .eq('inventory_item_id', c.inventoryItemId)
          .eq('status', 'pending')
          .maybeSingle();

        if (existingPending?.id) {
          const {error: updErr} = await supabase
            .from('pending_price_changes')
            .update({
              rule_id: c.ruleId,
              old_price: c.oldPrice,
              proposed_price: c.proposedPrice,
              market_price_at_eval: c.marketPriceAtEval,
              reason: c.reason,
            })
            .eq('id', existingPending.id);
          if (!updErr) queuedCount += 1;
        } else {
          const {error: insErr} = await supabase
            .from('pending_price_changes')
            .insert({
              org_id: orgId,
              inventory_item_id: c.inventoryItemId,
              rule_id: c.ruleId,
              old_price: c.oldPrice,
              proposed_price: c.proposedPrice,
              market_price_at_eval: c.marketPriceAtEval,
              reason: c.reason,
              status: 'pending',
            });
          if (!insErr) queuedCount += 1;
        }
      }
    }

    for (const c of autoCandidates) {
      const {error: rpcErr} = await supabase.rpc('apply_inventory_price_change', {
        p_org_id: orgId,
        p_inventory_item_id: c.inventoryItemId,
        p_rule_id: c.ruleId,
        p_new_price: c.proposedPrice,
        p_reason: c.reason,
        p_applied_by: 'rule_auto',
      });
      if (!rpcErr) {
        autoAppliedCount += 1;
      }
    }
  } else if (dryRun) {
    queuedCount = evalSummary.candidates.filter(
      (c) => c.effectiveApprovalMode === 'queue',
    ).length;
    autoAppliedCount = evalSummary.candidates.filter(
      (c) => c.effectiveApprovalMode === 'auto',
    ).length;
  }

  return {
    orgId,
    dryRun,
    evaluatedItems: items.length,
    activeRules: rules.length,
    queuedCount,
    autoAppliedCount,
    skippedIneligible: evalSummary.skippedIneligible,
    skippedCooldown: evalSummary.skippedCooldown,
    skippedMinDelta: evalSummary.skippedMinDelta,
    candidates: evalSummary.candidates,
  };
}

export async function evaluateAllOrgsRepricingRules(): Promise<{
  orgsEvaluated: number;
  queuedTotal: number;
  autoAppliedTotal: number;
}> {
  if (process.env.VITEST) {
    return {orgsEvaluated: 0, queuedTotal: 0, autoAppliedTotal: 0};
  }
  const supabase = getServiceSupabase();
  if (!supabase) {
    return {orgsEvaluated: 0, queuedTotal: 0, autoAppliedTotal: 0};
  }
  const {data: ruleOrgs, error} = await supabase
    .from('price_rules')
    .select('org_id')
    .eq('is_active', true);
  if (error || !ruleOrgs || ruleOrgs.length === 0) {
    return {orgsEvaluated: 0, queuedTotal: 0, autoAppliedTotal: 0};
  }
  const distinctOrgIds = Array.from(
    new Set(ruleOrgs.map((r: {org_id: string}) => r.org_id).filter(Boolean)),
  );
  let queuedTotal = 0;
  let autoAppliedTotal = 0;
  for (const orgId of distinctOrgIds) {
    const res = await evaluateOrgRepricingRules({supabase, orgId, dryRun: false});
    queuedTotal += res.queuedCount;
    autoAppliedTotal += res.autoAppliedCount;
  }
  return {
    orgsEvaluated: distinctOrgIds.length,
    queuedTotal,
    autoAppliedTotal,
  };
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as {orgId?: string; dryRun?: boolean};
  const queryDryRun =
    req.query?.dryRun === 'true' || req.query?.dryRun === '1' || body.dryRun === true;
  const orgId =
    (typeof body.orgId === 'string' && body.orgId.trim()) ||
    (typeof req.query?.orgId === 'string' && req.query.orgId.trim()) ||
    '';

  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.replace(/^Bearer\s+/i, '').trim() || '';
  const isCronAuthorized = Boolean(cronSecret && bearerToken && bearerToken === cronSecret);

  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(200).json({
      ok: true,
      mode: 'simulated',
      dryRun: queryDryRun,
      queuedCount: 0,
      autoAppliedCount: 0,
      candidates: [],
    });
    return;
  }

  if (!orgId) {
    res.status(400).json({error: 'orgId is required'});
    return;
  }

  if (!isCronAuthorized) {
    const auth = await authorizeOrgAdminRequest({supabase, authHeader, orgId});
    if (!auth.ok) {
      res.status(auth.status).json({error: auth.error});
      return;
    }
  }

  try {
    const result = await evaluateOrgRepricingRules({
      supabase,
      orgId,
      dryRun: queryDryRun,
    });
    res.status(200).json({ok: true, ...result});
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to evaluate repricing rules',
    });
  }
}

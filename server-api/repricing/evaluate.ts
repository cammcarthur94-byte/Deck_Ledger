import type {Request, Response} from 'express';
import {getOrgCurrencyContext} from '../../src/lib/currency';
import {verifyCronAuthorization} from '../cron/sync-tcgcsv';
import {
  authorizeOrgAdminRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import {
  evaluateRepricingRules,
  type RepricingCandidate,
} from '../../src/lib/repricingEngine';
import type {InventoryItem, Organization, PriceRule} from '../../src/types/domain';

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

  const REPRICE_ITEM_COLUMNS =
    'id, org_id, category, set_name, condition, is_bulk, exclude_from_listing, manual_price_override, cost_basis, purchase_cost, market_price, market_price_usd, list_price, status, created_at, updated_at, last_repriced_at, listed_at, deleted_at';
  const PAGE_SIZE = 1000;

  const [{data: rulesData, error: rulesErr}, {data: orgData}] = await Promise.all([
    supabase
      .from('price_rules')
      .select('*')
      .eq('org_id', orgId)
      .eq('is_active', true)
      .order('priority', {ascending: true}),
    supabase
      .from('organizations')
      .select('*')
      .eq('id', orgId)
      .maybeSingle(),
  ]);

  if (rulesErr) throw rulesErr;

  const items: InventoryItem[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const {data: pageData, error: pageErr} = await supabase
      .from('inventory_items')
      .select(REPRICE_ITEM_COLUMNS)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .order('id', {ascending: true})
      .range(offset, offset + PAGE_SIZE - 1);
    if (pageErr) throw pageErr;
    const rows = (pageData ?? []) as InventoryItem[];
    items.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }

  const rules = (rulesData ?? []) as PriceRule[];
  const currencyCtx = orgData
    ? getOrgCurrencyContext(orgData as Organization)
    : undefined;

  const evalSummary = evaluateRepricingRules({items, rules, currencyCtx});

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
      const candidateItemIds = queueCandidates.map((c) => c.inventoryItemId);
      const {data: existingPendingRows} = await supabase
        .from('pending_price_changes')
        .select('id, inventory_item_id')
        .eq('org_id', orgId)
        .eq('status', 'pending')
        .in('inventory_item_id', candidateItemIds);

      const existingByItemId = new Map<string, string>();
      for (const row of (existingPendingRows ?? []) as Array<{id: string; inventory_item_id: string}>) {
        existingByItemId.set(row.inventory_item_id, row.id);
      }

      const toInsert: Array<Record<string, unknown>> = [];
      const toUpdate: Array<{id: string; candidate: RepricingCandidate}> = [];
      for (const c of queueCandidates) {
        const existingId = existingByItemId.get(c.inventoryItemId);
        if (existingId) {
          toUpdate.push({id: existingId, candidate: c});
        } else {
          toInsert.push({
            org_id: orgId,
            inventory_item_id: c.inventoryItemId,
            rule_id: c.ruleId,
            old_price: c.oldPrice,
            proposed_price: c.proposedPrice,
            market_price_at_eval: c.marketPriceAtEval,
            reason: c.reason,
            status: 'pending',
          });
        }
      }

      if (toInsert.length > 0) {
        const {error: insErr} = await supabase
          .from('pending_price_changes')
          .insert(toInsert);
        if (!insErr) queuedCount += toInsert.length;
      }

      if (toUpdate.length > 0) {
        const results = await Promise.all(
          toUpdate.map(({id, candidate: c}) =>
            supabase
              .from('pending_price_changes')
              .update({
                rule_id: c.ruleId,
                old_price: c.oldPrice,
                proposed_price: c.proposedPrice,
                market_price_at_eval: c.marketPriceAtEval,
                reason: c.reason,
              })
              .eq('id', id),
          ),
        );
        queuedCount += results.filter((r) => !r.error).length;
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

  const authHeader = req.headers.authorization;
  const isCronAuthorized = verifyCronAuthorization(authHeader, process.env.CRON_SECRET);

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

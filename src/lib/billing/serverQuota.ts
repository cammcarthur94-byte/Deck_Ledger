import type {SupabaseClient} from '@supabase/supabase-js';
import {
  checkMarketplaceSyncLimit,
  createDefaultOrgBilling,
  EXTRA_SEAT_MONTHLY_PRICE_USD,
  getBillingPlanConfig,
  getBillingUsageSummary,
  getPlanEntitlements,
  SCAN_PACK_1000_ADDON,
  SCAN_PACK_ADDON,
  toBillingPlanId,
  type BillingPlanId,
  type BillingStatus,
  type OrgBillingRecord,
} from '@/src/lib/billing/plans';

export interface ConsumeScanQuotaResult {
  allowed: boolean;
  source: 'monthly' | 'bonus' | 'none';
  scans_used: number;
  monthly_cap: number;
  bonus_balance: number;
  usage_pct: number;
}

export interface StripeWebhookEventLike {
  id: string;
  type: string;
  data: {
    object: Record<string, unknown>;
  };
}

// In-memory store for offline demo mode and unit tests
const inMemoryBillingStore = new Map<string, OrgBillingRecord>();
const inMemoryWebhookEventIds = new Set<string>();

export function resetBillingQuotaStoreForTest(): void {
  inMemoryBillingStore.clear();
  inMemoryWebhookEventIds.clear();
}

export function seedOrgBillingForTest(record: OrgBillingRecord): void {
  inMemoryBillingStore.set(record.org_id, {...record});
}

export function getInMemoryOrgBilling(orgId: string): OrgBillingRecord | null {
  return inMemoryBillingStore.get(orgId) ?? null;
}

async function syncNonStripeTrialFromOrgPlan(
  supabase: SupabaseClient,
  orgId: string,
): Promise<boolean> {
  try {
    const [{data: orgRow}, {data: billingRow}] = await Promise.all([
      supabase.from('organizations').select('plan_tier, billing_status').eq('id', orgId).maybeSingle(),
      supabase
        .from('org_billing')
        .select('plan_id, status, stripe_subscription_id')
        .eq('org_id', orgId)
        .maybeSingle(),
    ]);

    const orgPlanTier = (orgRow as {plan_tier?: string | null} | null)?.plan_tier;
    const orgBillingStatus = (orgRow as {billing_status?: string | null} | null)?.billing_status;
    if (
      orgPlanTier !== 'starter' &&
      orgPlanTier !== 'pro' &&
      orgPlanTier !== 'business' &&
      orgPlanTier !== 'scale'
    ) {
      return false;
    }

    const expectedPlanId = toBillingPlanId(orgPlanTier);
    const existing = billingRow as {
      plan_id?: string | null;
      status?: string | null;
      stripe_subscription_id?: string | null;
    } | null;

    if (existing?.stripe_subscription_id) {
      return false;
    }
    if (existing && existing.plan_id !== 'trial') {
      return false;
    }

    const nextStatus: BillingStatus =
      orgBillingStatus === 'past_due' ||
      orgBillingStatus === 'canceled' ||
      orgBillingStatus === 'expired'
        ? orgBillingStatus
        : 'active';

    const {error} = await supabase
      .from('org_billing')
      .upsert(
        {
          org_id: orgId,
          plan_id: expectedPlanId,
          status: nextStatus,
          trial_ends_at: null,
          updated_at: new Date().toISOString(),
        },
        {onConflict: 'org_id'},
      );
    return !error;
  } catch {
    return false;
  }
}

export async function consumeOrgScanQuota(params: {
  orgId: string;
  planTier?: string | null;
  supabase?: SupabaseClient | null;
  nowMs?: number;
}): Promise<ConsumeScanQuotaResult> {
  const planId = toBillingPlanId(params.planTier);
  const defaultCap = getBillingPlanConfig(planId).monthlyScanCap;

  if (params.supabase) {
    const {data, error} = await params.supabase.rpc('consume_scan_quota', {
      p_org_id: params.orgId,
      p_monthly_cap: null,
    });
    if (error || !data || typeof data !== 'object') {
      return {
        allowed: false,
        source: 'none',
        scans_used: 0,
        monthly_cap: defaultCap,
        bonus_balance: 0,
        usage_pct: 100,
      };
    }
    let row = data as Partial<ConsumeScanQuotaResult>;
    if (!row.allowed) {
      const synced = await syncNonStripeTrialFromOrgPlan(params.supabase, params.orgId);
      if (synced) {
        const retry = await params.supabase.rpc('consume_scan_quota', {
          p_org_id: params.orgId,
          p_monthly_cap: null,
        });
        if (!retry.error && retry.data && typeof retry.data === 'object') {
          row = retry.data as Partial<ConsumeScanQuotaResult>;
        }
      }
    }
    return {
      allowed: Boolean(row.allowed),
      source: row.source === 'monthly' || row.source === 'bonus' ? row.source : 'none',
      scans_used: Number(row.scans_used ?? 0),
      monthly_cap: Number(row.monthly_cap ?? defaultCap),
      bonus_balance: Number(row.bonus_balance ?? 0),
      usage_pct: Number(row.usage_pct ?? 0),
    };
  }

  // In-memory atomic path (demo / unit test fallback)
  let record = inMemoryBillingStore.get(params.orgId);
  if (!record) {
    record = createDefaultOrgBilling(params.orgId, planId, 0, 0);
    inMemoryBillingStore.set(params.orgId, record);
  }

  const nowMs = params.nowMs ?? Date.now();
  const summary = getBillingUsageSummary(record, nowMs);
  if (summary.status === 'expired' && record.status !== 'expired') {
    record.status = 'expired';
  }

  const isActiveStatus = summary.status === 'active' || summary.status === 'trialing';
  if (!isActiveStatus) {
    return {
      allowed: false,
      source: 'none',
      scans_used: record.scans_used_this_period,
      monthly_cap: summary.monthlyCap,
      bonus_balance: record.bonus_scans_balance,
      usage_pct: summary.usagePct,
    };
  }

  if (record.scans_used_this_period < summary.monthlyCap) {
    record.scans_used_this_period += 1;
    record.updated_at = new Date(nowMs).toISOString();
    const updated = getBillingUsageSummary(record, nowMs);
    return {
      allowed: true,
      source: 'monthly',
      scans_used: record.scans_used_this_period,
      monthly_cap: updated.monthlyCap,
      bonus_balance: record.bonus_scans_balance,
      usage_pct: updated.usagePct,
    };
  }

  if (record.bonus_scans_balance > 0) {
    record.bonus_scans_balance -= 1;
    record.updated_at = new Date(nowMs).toISOString();
    const updated = getBillingUsageSummary(record, nowMs);
    return {
      allowed: true,
      source: 'bonus',
      scans_used: record.scans_used_this_period,
      monthly_cap: updated.monthlyCap,
      bonus_balance: record.bonus_scans_balance,
      usage_pct: updated.usagePct,
    };
  }

  return {
    allowed: false,
    source: 'none',
    scans_used: record.scans_used_this_period,
    monthly_cap: summary.monthlyCap,
    bonus_balance: record.bonus_scans_balance,
    usage_pct: summary.usagePct,
  };
}

export async function refundOrgScanQuota(params: {
  orgId: string;
  source: 'monthly' | 'bonus' | 'none';
  supabase?: SupabaseClient | null;
}): Promise<void> {
  if (params.source === 'none') return;

  if (params.supabase) {
    await params.supabase.rpc('refund_scan_quota', {
      p_org_id: params.orgId,
      p_source: params.source,
    });
    return;
  }

  const record = inMemoryBillingStore.get(params.orgId);
  if (!record) return;
  if (params.source === 'monthly') {
    record.scans_used_this_period = Math.max(0, record.scans_used_this_period - 1);
  } else if (params.source === 'bonus') {
    record.bonus_scans_balance += 1;
  }
  record.updated_at = new Date().toISOString();
}

function mapStripeSubscriptionStatus(raw: unknown): BillingStatus {
  switch (String(raw ?? '').toLowerCase()) {
    case 'trialing':
      return 'trialing';
    case 'active':
      return 'active';
    case 'past_due':
    case 'unpaid':
      return 'past_due';
    case 'canceled':
    case 'incomplete_expired':
      return 'canceled';
    default:
      return 'active';
  }
}

function unixSecToIso(val: unknown): string | null {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return new Date(val * 1000).toISOString();
  }
  if (typeof val === 'string' && val.trim()) {
    return val;
  }
  return null;
}

export async function processStripeWebhookEvent(params: {
  event: StripeWebhookEventLike;
  supabase?: SupabaseClient | null;
}): Promise<{duplicate: boolean; handled: boolean}> {
  const {event, supabase} = params;

  // 1. Strict idempotency check by stripe_event_id
  if (supabase) {
    const {error: insertErr} = await supabase.from('billing_webhook_events').insert({
      stripe_event_id: event.id,
      event_type: event.type,
    });
    if (insertErr) {
      // Unique violation (23505) means event was already processed
      if (insertErr.code === '23505') {
        return {duplicate: true, handled: false};
      }
      throw new Error(`Failed to record billing webhook event: ${insertErr.message}`);
    }
  } else {
    if (inMemoryWebhookEventIds.has(event.id)) {
      return {duplicate: true, handled: false};
    }
    inMemoryWebhookEventIds.add(event.id);
  }

  const obj = event.data.object ?? {};
  const metadata = (obj.metadata as Record<string, unknown> | undefined) ?? {};
  const orgId = typeof metadata.org_id === 'string' ? metadata.org_id.trim() : '';

  try {
    if (event.type === 'checkout.session.completed') {
      const mode = String(obj.mode ?? '');
      const purchaseType = String(metadata.purchase_type ?? '');
      const bonusScans =
        purchaseType === 'scan_pack_1000'
          ? SCAN_PACK_1000_ADDON.bonusScans
          : purchaseType === 'scan_pack_250'
            ? SCAN_PACK_ADDON.bonusScans
            : 0;
      if (mode === 'payment' && bonusScans > 0 && orgId) {
        if (supabase) {
          const {error} = await supabase.rpc('credit_bonus_scans', {
            p_org_id: orgId,
            p_scans: bonusScans,
          });
          if (error) {
            throw new Error(`credit_bonus_scans failed: ${error.message}`);
          }
        } else {
          const cur =
            inMemoryBillingStore.get(orgId) ?? createDefaultOrgBilling(orgId, 'trial', 0, 0);
          cur.bonus_scans_balance += bonusScans;
          cur.updated_at = new Date().toISOString();
          inMemoryBillingStore.set(orgId, cur);
        }
        return {duplicate: false, handled: true};
      }
      return {duplicate: false, handled: false};
    }

    if (
      event.type === 'customer.subscription.created' ||
      event.type === 'customer.subscription.updated'
    ) {
      const stripeSubId = typeof obj.id === 'string' ? obj.id : null;
      const stripeCustId = typeof obj.customer === 'string' ? obj.customer : null;
      const purchaseType = String(metadata.purchase_type ?? '');

      if (purchaseType === 'inventory_pack_50k') {
        const itemsObj = obj.items as {data?: Array<{quantity?: number}>} | undefined;
        const itemQty = itemsObj?.data?.[0]?.quantity;
        const metaQty = Number(metadata.inventory_pack_qty ?? 0);
        const packQty = Math.max(0, Math.floor(typeof itemQty === 'number' ? itemQty : metaQty || 1));

        if (supabase && orgId) {
          const {error} = await supabase
            .from('org_billing')
            .update({
              inventory_pack_qty: packQty,
              updated_at: new Date().toISOString(),
            })
            .eq('org_id', orgId);
          if (error) {
            throw new Error(`org_billing inventory pack update failed: ${error.message}`);
          }
          return {duplicate: false, handled: true};
        }
        if (orgId) {
          const existing =
            inMemoryBillingStore.get(orgId) ?? createDefaultOrgBilling(orgId, 'store', 0, 0);
          existing.inventory_pack_qty = packQty;
          existing.updated_at = new Date().toISOString();
          inMemoryBillingStore.set(orgId, existing);
          return {duplicate: false, handled: true};
        }
        return {duplicate: false, handled: false};
      }

      const planId = toBillingPlanId(
        typeof metadata.plan_id === 'string' ? metadata.plan_id : 'shop_pro',
      ) as BillingPlanId;
      const status = mapStripeSubscriptionStatus(obj.status);
      const periodStart = unixSecToIso(obj.current_period_start);
      const periodEnd = unixSecToIso(obj.current_period_end);
      const cancelAtPeriodEnd = Boolean(obj.cancel_at_period_end);

      if (supabase) {
        let existingRow: {org_id: string; current_period_start: string | null} | null = null;
        if (orgId) {
          const {data, error} = await supabase
            .from('org_billing')
            .select('org_id, current_period_start')
            .eq('org_id', orgId)
            .maybeSingle();
          if (error) {
            throw new Error(`org_billing lookup failed: ${error.message}`);
          }
          existingRow = (data as {org_id: string; current_period_start: string | null} | null) ?? null;
        } else if (stripeSubId) {
          const {data, error} = await supabase
            .from('org_billing')
            .select('org_id, current_period_start')
            .eq('stripe_subscription_id', stripeSubId)
            .maybeSingle();
          if (error) {
            throw new Error(`org_billing subscription lookup failed: ${error.message}`);
          }
          existingRow = (data as {org_id: string; current_period_start: string | null} | null) ?? null;
        }
        const targetOrgId = orgId || existingRow?.org_id || '';
        if (!targetOrgId) return {duplicate: false, handled: false};

        const isNewPeriod =
          Boolean(periodStart) && existingRow?.current_period_start !== periodStart;
        const updatePayload: Record<string, unknown> = {
          org_id: targetOrgId,
          plan_id: planId,
          status,
          stripe_customer_id: stripeCustId,
          stripe_subscription_id: stripeSubId,
          current_period_start: periodStart,
          current_period_end: periodEnd,
          cancel_at_period_end: cancelAtPeriodEnd,
          updated_at: new Date().toISOString(),
        };
        if (isNewPeriod) {
          updatePayload.scans_used_this_period = 0;
        }
        const {error: upsertErr} = await supabase
          .from('org_billing')
          .upsert(updatePayload, {onConflict: 'org_id'});
        if (upsertErr) {
          throw new Error(`org_billing upsert failed: ${upsertErr.message}`);
        }
        return {duplicate: false, handled: true};
      }

      if (orgId) {
        const existing =
          inMemoryBillingStore.get(orgId) ?? createDefaultOrgBilling(orgId, planId, 0, 0);
        const isNewPeriod =
          Boolean(periodStart) && existing.current_period_start !== periodStart;
        existing.plan_id = planId;
        existing.status = status;
        existing.stripe_customer_id = stripeCustId ?? existing.stripe_customer_id;
        existing.stripe_subscription_id = stripeSubId ?? existing.stripe_subscription_id;
        existing.current_period_start = periodStart ?? existing.current_period_start;
        existing.current_period_end = periodEnd ?? existing.current_period_end;
        existing.cancel_at_period_end = cancelAtPeriodEnd;
        if (isNewPeriod) {
          existing.scans_used_this_period = 0;
        }
        existing.updated_at = new Date().toISOString();
        inMemoryBillingStore.set(orgId, existing);
        return {duplicate: false, handled: true};
      }
      return {duplicate: false, handled: false};
    }

    if (event.type === 'customer.subscription.deleted') {
      const stripeSubId = typeof obj.id === 'string' ? obj.id : null;
      const purchaseType = String(metadata.purchase_type ?? '');

      if (purchaseType === 'inventory_pack_50k') {
        if (supabase && orgId) {
          const {error} = await supabase
            .from('org_billing')
            .update({
              inventory_pack_qty: 0,
              updated_at: new Date().toISOString(),
            })
            .eq('org_id', orgId);
          if (error) {
            throw new Error(`org_billing inventory pack cancel failed: ${error.message}`);
          }
          return {duplicate: false, handled: true};
        }
        if (orgId && inMemoryBillingStore.has(orgId)) {
          const existing = inMemoryBillingStore.get(orgId)!;
          existing.inventory_pack_qty = 0;
          existing.updated_at = new Date().toISOString();
          return {duplicate: false, handled: true};
        }
        return {duplicate: false, handled: false};
      }

      if (supabase) {
        const query = supabase
          .from('org_billing')
          .update({
            status: 'canceled',
            cancel_at_period_end: false,
            updated_at: new Date().toISOString(),
          });
        if (orgId) {
          const {error} = await query.eq('org_id', orgId);
          if (error) {
            throw new Error(`org_billing cancel failed: ${error.message}`);
          }
        } else if (stripeSubId) {
          const {error} = await query.eq('stripe_subscription_id', stripeSubId);
          if (error) {
            throw new Error(`org_billing subscription cancel failed: ${error.message}`);
          }
        }
        return {duplicate: false, handled: true};
      }

      if (orgId && inMemoryBillingStore.has(orgId)) {
        const existing = inMemoryBillingStore.get(orgId)!;
        existing.status = 'canceled';
        existing.cancel_at_period_end = false;
        existing.updated_at = new Date().toISOString();
        return {duplicate: false, handled: true};
      }
      return {duplicate: false, handled: false};
    }

    if (event.type === 'invoice.payment_failed') {
      const stripeCustId = typeof obj.customer === 'string' ? obj.customer : null;
      if (supabase) {
        const query = supabase
          .from('org_billing')
          .update({status: 'past_due', updated_at: new Date().toISOString()});
        if (orgId) {
          const {error} = await query.eq('org_id', orgId);
          if (error) {
            throw new Error(`org_billing past_due update failed: ${error.message}`);
          }
        } else if (stripeCustId) {
          const {error} = await query.eq('stripe_customer_id', stripeCustId);
          if (error) {
            throw new Error(`org_billing customer past_due update failed: ${error.message}`);
          }
        }
        return {duplicate: false, handled: true};
      }

      if (orgId && inMemoryBillingStore.has(orgId)) {
        const existing = inMemoryBillingStore.get(orgId)!;
        existing.status = 'past_due';
        existing.updated_at = new Date().toISOString();
        return {duplicate: false, handled: true};
      }
      return {duplicate: false, handled: false};
    }

    return {duplicate: false, handled: false};
  } catch (err) {
    // Roll back idempotency lock so Stripe can safely retry failed mutations
    if (supabase) {
      await supabase
        .from('billing_webhook_events')
        .delete()
        .eq('stripe_event_id', event.id);
    } else {
      inMemoryWebhookEventIds.delete(event.id);
    }
    throw err;
  }
}

export interface SeatLimitCheckResult {
  allowed: boolean;
  status: 200 | 403;
  code?: 'SEAT_LIMIT_REACHED';
  currentSeats: number;
  maxSeats: number;
  extraSeatMonthlyUsd: number;
  error?: string;
}

export async function checkOrgSeatLimit(params: {
  orgId: string;
  planId?: BillingPlanId;
  extraSeatsPurchased?: number;
  currentMemberCount?: number;
  supabase?: SupabaseClient | null;
}): Promise<SeatLimitCheckResult> {
  let planId = params.planId;
  let currentSeats = params.currentMemberCount ?? 1;
  const extraSeats = Math.max(0, Math.floor(params.extraSeatsPurchased ?? 0));

  if (params.supabase) {
    if (!planId) {
      const {data: billingRow} = await params.supabase
        .from('org_billing')
        .select('plan_id')
        .eq('org_id', params.orgId)
        .maybeSingle();
      planId = toBillingPlanId((billingRow as {plan_id?: string} | null)?.plan_id ?? 'trial');
    }

    if (params.currentMemberCount === undefined) {
      const {count} = await params.supabase
        .from('org_members')
        .select('user_id', {count: 'exact', head: true})
        .eq('org_id', params.orgId);
      currentSeats = typeof count === 'number' ? count : 1;
    }
  } else {
    if (!planId) {
      planId = inMemoryBillingStore.get(params.orgId)?.plan_id ?? 'trial';
    }
  }

  const plan = getBillingPlanConfig(planId);
  const maxSeats = plan.seats + extraSeats;
  if (currentSeats >= maxSeats) {
    return {
      allowed: false,
      status: 403,
      code: 'SEAT_LIMIT_REACHED',
      currentSeats,
      maxSeats,
      extraSeatMonthlyUsd: EXTRA_SEAT_MONTHLY_PRICE_USD,
      error: `Seat limit reached (${currentSeats}/${maxSeats} seats used on ${plan.name}). Add an extra seat (+$${EXTRA_SEAT_MONTHLY_PRICE_USD}/mo) or upgrade your plan.`,
    };
  }

  return {
    allowed: true,
    status: 200,
    currentSeats,
    maxSeats,
    extraSeatMonthlyUsd: EXTRA_SEAT_MONTHLY_PRICE_USD,
  };
}

export interface InventoryLimitCheckResult {
  allowed: boolean;
  status: 200 | 403;
  code?: 'INVENTORY_LIMIT_REACHED';
  currentCount: number;
  additionalItems: number;
  limit: number | null;
  remaining: number | null;
  planName: string;
  error?: string;
}

export async function checkOrgInventoryLimit(params: {
  orgId: string;
  additionalItems?: number;
  currentInventoryCount?: number;
  supabase?: SupabaseClient | null;
}): Promise<InventoryLimitCheckResult> {
  const additionalItems = Math.max(0, Math.floor(params.additionalItems ?? 1));
  let planId: BillingPlanId = 'trial';
  let inventoryPackQty = 0;
  let currentCount = Math.max(0, Math.floor(params.currentInventoryCount ?? 0));

  if (params.supabase) {
    const [{data: billingRow}, {data: orgRow}] = await Promise.all([
      params.supabase
        .from('org_billing')
        .select('plan_id, inventory_pack_qty')
        .eq('org_id', params.orgId)
        .maybeSingle(),
      params.supabase
        .from('organizations')
        .select('plan_tier')
        .eq('id', params.orgId)
        .maybeSingle(),
    ]);

    const billingPlan = (billingRow as {plan_id?: string | null} | null)?.plan_id;
    const orgPlanTier = (orgRow as {plan_tier?: string | null} | null)?.plan_tier;
    planId = toBillingPlanId(billingPlan ?? orgPlanTier ?? 'trial');
    inventoryPackQty = Math.max(
      0,
      Math.floor((billingRow as {inventory_pack_qty?: number | null} | null)?.inventory_pack_qty ?? 0),
    );

    if (params.currentInventoryCount === undefined) {
      const {count} = await params.supabase
        .from('inventory_items')
        .select('id', {count: 'exact', head: true})
        .eq('org_id', params.orgId)
        .is('deleted_at', null);
      currentCount = typeof count === 'number' ? count : 0;
    }
  } else {
    const record = inMemoryBillingStore.get(params.orgId);
    if (record) {
      planId = record.plan_id;
      inventoryPackQty = Math.max(0, Math.floor(record.inventory_pack_qty ?? 0));
    }
  }

  const entitlements = getPlanEntitlements({
    plan_id: planId,
    inventory_pack_qty: inventoryPackQty,
  });

  if (entitlements.inventoryLimit === null) {
    return {
      allowed: true,
      status: 200,
      currentCount,
      additionalItems,
      limit: null,
      remaining: null,
      planName: entitlements.plan.name,
    };
  }

  const limit = entitlements.inventoryLimit;
  const remaining = Math.max(0, limit - currentCount);
  if (currentCount + additionalItems > limit) {
    return {
      allowed: false,
      status: 403,
      code: 'INVENTORY_LIMIT_REACHED',
      currentCount,
      additionalItems,
      limit,
      remaining,
      planName: entitlements.plan.name,
      error: `Inventory limit reached (${currentCount.toLocaleString()} of ${limit.toLocaleString()} slots used on ${entitlements.plan.name}). Upgrade to Scale or add +50k inventory slots.`,
    };
  }

  return {
    allowed: true,
    status: 200,
    currentCount,
    additionalItems,
    limit,
    remaining,
    planName: entitlements.plan.name,
  };
}

export interface ServerMarketplaceSyncLimitResult {
  allowed: boolean;
  status: 200 | 403;
  code?: 'MARKETPLACE_SYNC_LIMIT_REACHED';
  connectedCount: number;
  limit: number | null;
  planName: string;
  error?: string;
}

export async function checkOrgMarketplaceSyncLimit(params: {
  orgId: string;
  targetPlatform: string;
  connectedPlatforms?: ReadonlyArray<string>;
  supabase?: SupabaseClient | null;
}): Promise<ServerMarketplaceSyncLimitResult> {
  let planId: BillingPlanId = 'trial';
  let connectedPlatforms: string[] = [...(params.connectedPlatforms ?? [])];

  if (params.supabase) {
    try {
      const [{data: billingRow}, {data: orgRow}] = await Promise.all([
        params.supabase
          .from('org_billing')
          .select('plan_id')
          .eq('org_id', params.orgId)
          .maybeSingle(),
        params.supabase
          .from('organizations')
          .select('plan_tier')
          .eq('id', params.orgId)
          .maybeSingle(),
      ]);

      const billingPlan = (billingRow as {plan_id?: string | null} | null)?.plan_id;
      const orgPlanTier = (orgRow as {plan_tier?: string | null} | null)?.plan_tier;
      planId = toBillingPlanId(billingPlan ?? orgPlanTier ?? 'trial');

      if (params.connectedPlatforms === undefined) {
        const {data: connRows} = await params.supabase
          .from('marketplace_connections')
          .select('platform')
          .eq('org_id', params.orgId)
          .eq('status', 'connected');
        connectedPlatforms = ((connRows ?? []) as Array<{platform?: string}>)
          .map((r) => r.platform ?? '')
          .filter(Boolean);
      }
    } catch {
      return {
        allowed: true,
        status: 200,
        connectedCount: connectedPlatforms.length,
        limit: null,
        planName: 'Store',
      };
    }
  } else {
    const record = inMemoryBillingStore.get(params.orgId);
    if (record) {
      planId = record.plan_id;
    }
  }

  const check = checkMarketplaceSyncLimit({
    billing: {plan_id: planId},
    connectedPlatforms,
    targetPlatform: params.targetPlatform,
  });

  if (!check.allowed) {
    return {
      allowed: false,
      status: 403,
      code: 'MARKETPLACE_SYNC_LIMIT_REACHED',
      connectedCount: check.connectedCount,
      limit: check.limit,
      planName: check.planName,
      error: check.error,
    };
  }

  return {
    allowed: true,
    status: 200,
    connectedCount: check.connectedCount,
    limit: check.limit,
    planName: check.planName,
  };
}

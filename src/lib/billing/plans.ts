import type {PlanTier} from '@/src/types/domain';
import {FEATURES} from '@/src/config/features';

export type BillingPlanId = 'trial' | 'starter' | 'shop_pro' | 'store' | 'scale';
export type BillingAddOnId = 'scan_pack_250' | 'scan_pack_1000' | 'inventory_pack_50k';
export type BillingInterval = 'monthly' | 'annual';
export type BillingStatus = 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired';

export const EXTRA_SEAT_MONTHLY_PRICE_USD = 8;
export const INVENTORY_WARNING_THRESHOLD = 0.9;

export interface BillingPlanConfig {
  id: BillingPlanId;
  legacyTier: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceUsd: number;
  annualMonthlyPriceUsd: number;
  annualBilledUsd: number;
  monthlyScanCap: number;
  seats: number;
  gamesIncluded: 'all';
  channelsLabel: string;
  maxChannels: number | null;
  prioritySync?: boolean;
  /** Active inventory slot limit. `null` denotes unlimited. */
  activeCardsCap: number | null;
  popular?: boolean;
  features: string[];
  comingSoonFeatures?: string[];
}

export interface ScanPackConfig {
  id: 'scan_pack_250' | 'scan_pack_1000';
  name: string;
  priceUsd: number;
  bonusScans: number;
  description: string;
}

export interface InventoryPackConfig {
  id: 'inventory_pack_50k';
  name: string;
  priceUsd: number;
  slotIncrement: number;
  stackable: boolean;
  description: string;
}

export interface OrgBillingRecord {
  org_id: string;
  plan_id: BillingPlanId;
  status: BillingStatus;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  trial_ends_at: string | null;
  cancel_at_period_end: boolean;
  scans_used_this_period: number;
  bonus_scans_balance: number;
  inventory_pack_qty?: number;
  updated_at: string;
}

export const MONTHLY_SCAN_CAPS: Record<BillingPlanId, number> = {
  trial: 50,
  starter: 3000,
  shop_pro: 8000,
  store: 20000,
  scale: 50000,
};

export const BILLING_PLANS: BillingPlanConfig[] = [
  {
    id: 'trial',
    legacyTier: 'starter',
    name: '7-Day Trial',
    tagline: 'Try AI scanning and slot tracking risk-free for 7 days.',
    monthlyPriceUsd: 0,
    annualMonthlyPriceUsd: 0,
    annualBilledUsd: 0,
    monthlyScanCap: MONTHLY_SCAN_CAPS.trial,
    seats: 1,
    gamesIncluded: 'all',
    channelsLabel: '1 marketplace',
    maxChannels: 1,
    activeCardsCap: 250,
    features: [
      '50 AI card scans (hard cap)',
      '1 team seat · All 16+ games included',
      'Up to 250 active cards · 1 marketplace',
      'Pull sheets, shelf slots & price rules',
    ],
  },
  {
    id: 'starter',
    legacyTier: 'starter',
    name: 'Starter',
    tagline: 'For solo sellers & weekend show dealers.',
    monthlyPriceUsd: 19,
    annualMonthlyPriceUsd: 15,
    annualBilledUsd: 180,
    monthlyScanCap: MONTHLY_SCAN_CAPS.starter,
    seats: 1,
    gamesIncluded: 'all',
    channelsLabel: '2 marketplaces',
    maxChannels: 2,
    prioritySync: false,
    activeCardsCap: 25000,
    features: [
      'QR mobile scanning',
      'CSV Hub (exports & templates for all marketplaces)',
      'Basic storage locations',
      'Market repricing across all 16+ games',
    ],
  },
  {
    id: 'shop_pro',
    legacyTier: 'pro',
    name: 'Pro',
    tagline: 'For active sellers & growing card shops.',
    monthlyPriceUsd: 49,
    annualMonthlyPriceUsd: 39,
    annualBilledUsd: 468,
    monthlyScanCap: MONTHLY_SCAN_CAPS.shop_pro,
    seats: 3,
    gamesIncluded: 'all',
    channelsLabel: '4 marketplaces',
    maxChannels: 4,
    prioritySync: false,
    activeCardsCap: 75000,
    popular: true,
    features: [
      'Everything in Starter, plus:',
      'Scan & Sift bin rules & printable pull sheets',
      'Full CSV Hub presets (TCGplayer, Mana Pool, ManaBox)',
      'Fee-aware repricing across 4 live marketplaces',
    ],
  },
  {
    id: 'store',
    legacyTier: 'business',
    name: 'Store',
    tagline: 'For local game stores & multi-counter shops.',
    monthlyPriceUsd: 99,
    annualMonthlyPriceUsd: 79,
    annualBilledUsd: 948,
    monthlyScanCap: MONTHLY_SCAN_CAPS.store,
    seats: 8,
    gamesIncluded: 'all',
    channelsLabel: 'All marketplaces',
    maxChannels: null,
    prioritySync: false,
    activeCardsCap: null,
    features: [
      'Everything in Pro, plus:',
      'Multi-room warehouse slots & bulk repricing floors',
      'Profit & loss analytics across all channels',
      'Saved CSV mapping profiles & one-click rollback',
    ],
    comingSoonFeatures: ['Buylist & Trade-In', 'Show Mode / Offline POS'],
  },
  {
    id: 'scale',
    legacyTier: 'scale',
    name: 'Scale',
    tagline: 'For multi-branch operations & high-volume breakers.',
    monthlyPriceUsd: 249,
    annualMonthlyPriceUsd: 199,
    annualBilledUsd: 2388,
    monthlyScanCap: MONTHLY_SCAN_CAPS.scale,
    seats: 15,
    gamesIncluded: 'all',
    channelsLabel: 'All + priority',
    maxChannels: null,
    prioritySync: true,
    activeCardsCap: null,
    features: [
      'Everything in Store, plus:',
      'Priority onboarding/migration & multi-branch stock',
      'Fastest sync polling & webhook priority',
      '15 seats with role-based staff activity logs',
    ],
    comingSoonFeatures: ['Buylist & Trade-In', 'Show Mode / Offline POS'],
  },
];

export const PAID_SUBSCRIPTION_PLANS = BILLING_PLANS.filter((p) => p.id !== 'trial');

export const SCAN_PACK_ADDON: ScanPackConfig = {
  id: 'scan_pack_250',
  name: 'Scan Pack 250',
  priceUsd: 5,
  bonusScans: 250,
  description: '+250 bonus AI scans · Never expires mid-month and rolls over until used.',
};

export const SCAN_PACK_1000_ADDON: ScanPackConfig = {
  id: 'scan_pack_1000',
  name: 'Scan Pack 1,000',
  priceUsd: 15,
  bonusScans: 1000,
  description: '+1,000 bonus AI scans · Best value for high-volume shops and shows.',
};

export const SCAN_PACK_ADDONS: ScanPackConfig[] = [
  SCAN_PACK_ADDON,
  SCAN_PACK_1000_ADDON,
];

export const INVENTORY_PACK_ADDON: InventoryPackConfig = {
  id: 'inventory_pack_50k',
  name: '+50,000 Inventory Slots',
  priceUsd: 20,
  slotIncrement: 50000,
  stackable: true,
  description: '+$20/mo per 50,000 inventory slots · Stackable so stores between 100k and 250k+ scale smoothly.',
};

export const STRIPE_PRICE_ENV_KEYS = {
  starter: {
    monthly: 'STRIPE_PRICE_STARTER_MONTHLY',
    annual: 'STRIPE_PRICE_STARTER_ANNUAL',
  },
  shop_pro: {
    monthly: 'STRIPE_PRICE_SHOP_PRO_MONTHLY',
    annual: 'STRIPE_PRICE_SHOP_PRO_ANNUAL',
  },
  store: {
    monthly: 'STRIPE_PRICE_STORE_MONTHLY',
    annual: 'STRIPE_PRICE_STORE_ANNUAL',
  },
  scale: {
    monthly: 'STRIPE_PRICE_SCALE_MONTHLY',
    annual: 'STRIPE_PRICE_SCALE_ANNUAL',
  },
  scan_pack_250: 'STRIPE_PRICE_SCAN_PACK_250',
  scan_pack_1000: 'STRIPE_PRICE_SCAN_PACK_1000',
  inventory_pack_50k: 'STRIPE_PRICE_INVENTORY_PACK_50K',
} as const;

export function getBillingPlanConfig(planId: BillingPlanId | string | null | undefined): BillingPlanConfig {
  return BILLING_PLANS.find((p) => p.id === planId) ?? BILLING_PLANS[1];
}

export function toBillingPlanId(planTier: PlanTier | BillingPlanId | string | null | undefined): BillingPlanId {
  if (
    planTier === 'trial' ||
    planTier === 'starter' ||
    planTier === 'shop_pro' ||
    planTier === 'store' ||
    planTier === 'scale'
  ) {
    return planTier;
  }
  if (planTier === 'pro') return 'shop_pro';
  if (planTier === 'business') return 'store';
  return 'starter';
}

export interface PlanEntitlements {
  plan: BillingPlanConfig;
  inventoryPackQty: number;
  baseInventoryLimit: number | null;
  inventoryLimit: number | null;
  monthlyScans: number;
  seatLimit: number;
  marketplaces: 'all' | number;
  prioritySync: boolean;
}

export function getPlanEntitlements(
  billing: Pick<OrgBillingRecord, 'plan_id'> & {inventory_pack_qty?: number | null},
): PlanEntitlements {
  const plan = getBillingPlanConfig(billing.plan_id);
  const inventoryPackQty = Math.max(0, Math.floor(billing.inventory_pack_qty ?? 0));
  const baseInventoryLimit = plan.activeCardsCap;
  const inventoryLimit =
    baseInventoryLimit === null
      ? null
      : baseInventoryLimit + inventoryPackQty * INVENTORY_PACK_ADDON.slotIncrement;

  return {
    plan,
    inventoryPackQty,
    baseInventoryLimit,
    inventoryLimit,
    monthlyScans: plan.monthlyScanCap,
    seatLimit: plan.seats,
    marketplaces: plan.maxChannels === null ? 'all' : plan.maxChannels,
    prioritySync: Boolean(plan.prioritySync),
  };
}

export interface MarketplaceSyncLimitCheckResult {
  allowed: boolean;
  connectedCount: number;
  limit: number | null;
  planName: string;
  error?: string;
}

export function checkMarketplaceSyncLimit(params: {
  billing: Pick<OrgBillingRecord, 'plan_id'>;
  connectedPlatforms: ReadonlyArray<string>;
  targetPlatform: string;
}): MarketplaceSyncLimitCheckResult {
  const plan = getBillingPlanConfig(params.billing.plan_id);
  const uniqueConnected = Array.from(new Set(params.connectedPlatforms));
  const alreadyConnected = uniqueConnected.includes(params.targetPlatform);
  const limit = plan.maxChannels;

  if (limit === null || alreadyConnected || uniqueConnected.length < limit) {
    return {
      allowed: true,
      connectedCount: uniqueConnected.length,
      limit,
      planName: plan.name,
    };
  }

  return {
    allowed: false,
    connectedCount: uniqueConnected.length,
    limit,
    planName: plan.name,
    error: `Your ${plan.name} plan includes up to ${limit} live synced marketplaces (${uniqueConnected.length}/${limit} active). Upgrade your plan to sync more live channels — CSV exports & templates remain available for all marketplaces.`,
  };
}

export interface InventoryUsageSummary {
  entitlements: PlanEntitlements;
  used: number;
  limit: number | null;
  remaining: number | null;
  usagePct: number;
  isAt90Pct: boolean;
  isAtLimit: boolean;
}

export function getInventoryUsageSummary(
  billing: Pick<OrgBillingRecord, 'plan_id'> & {inventory_pack_qty?: number | null},
  currentInventoryCount: number,
): InventoryUsageSummary {
  const entitlements = getPlanEntitlements(billing);
  const used = Math.max(0, Math.floor(currentInventoryCount));
  const limit = entitlements.inventoryLimit;
  if (limit === null) {
    return {
      entitlements,
      used,
      limit: null,
      remaining: null,
      usagePct: 0,
      isAt90Pct: false,
      isAtLimit: false,
    };
  }
  const remaining = Math.max(0, limit - used);
  const usagePct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  const isAtLimit = used >= limit;
  const isAt90Pct = !isAtLimit && limit > 0 && used >= Math.ceil(limit * INVENTORY_WARNING_THRESHOLD);
  return {
    entitlements,
    used,
    limit,
    remaining,
    usagePct,
    isAt90Pct,
    isAtLimit,
  };
}

export function toLegacyPlanTier(planId: BillingPlanId): PlanTier {
  return getBillingPlanConfig(planId).legacyTier;
}

export interface BillingUsageSummary {
  plan: BillingPlanConfig;
  status: BillingStatus;
  monthlyCap: number;
  scansUsed: number;
  bonusBalance: number;
  remainingMonthly: number;
  totalRemaining: number;
  usagePct: number;
  isAt80Pct: boolean;
  isAt100Pct: boolean;
  isPaused: boolean;
}

export function getBillingUsageSummary(
  billing: Pick<
    OrgBillingRecord,
    'plan_id' | 'status' | 'scans_used_this_period' | 'bonus_scans_balance' | 'trial_ends_at'
  >,
  nowMs: number = Date.now(),
): BillingUsageSummary {
  const plan = getBillingPlanConfig(billing.plan_id);
  const monthlyCap = plan.monthlyScanCap;
  const scansUsed = Math.max(0, billing.scans_used_this_period);
  const bonusBalance = Math.max(0, billing.bonus_scans_balance);
  const remainingMonthly = Math.max(0, monthlyCap - scansUsed);
  const totalRemaining = remainingMonthly + bonusBalance;
  const usagePct = monthlyCap > 0 ? Math.min(100, Math.round((scansUsed / monthlyCap) * 100)) : 100;

  const trialExpired =
    billing.plan_id === 'trial' &&
    billing.trial_ends_at !== null &&
    Number.isFinite(Date.parse(billing.trial_ends_at)) &&
    Date.parse(billing.trial_ends_at) <= nowMs;

  const inactiveStatus =
    billing.status === 'canceled' || billing.status === 'expired' || billing.status === 'past_due';

  const isAt100Pct = remainingMonthly === 0 && bonusBalance === 0;
  const isAt80Pct = !isAt100Pct && usagePct >= 80 && bonusBalance === 0;
  const isPaused = isAt100Pct || trialExpired || inactiveStatus;

  return {
    plan,
    status: trialExpired ? 'expired' : billing.status,
    monthlyCap,
    scansUsed,
    bonusBalance,
    remainingMonthly,
    totalRemaining,
    usagePct,
    isAt80Pct,
    isAt100Pct,
    isPaused,
  };
}

export function createDefaultOrgBilling(
  orgId: string,
  planTier: PlanTier | BillingPlanId = 'shop_pro',
  scansUsed = 0,
  bonusBalance = 0,
): OrgBillingRecord {
  const now = new Date();
  const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const planId = toBillingPlanId(planTier);
  return {
    org_id: orgId,
    plan_id: planId,
    status: planId === 'trial' ? 'trialing' : 'active',
    stripe_customer_id: null,
    stripe_subscription_id: null,
    current_period_start: now.toISOString(),
    current_period_end: periodEnd.toISOString(),
    trial_ends_at:
      planId === 'trial' ? new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString() : null,
    cancel_at_period_end: false,
    scans_used_this_period: scansUsed,
    bonus_scans_balance: bonusBalance,
    inventory_pack_qty: 0,
    updated_at: now.toISOString(),
  };
}

export function countMonthlyScans(
  scanItems: ReadonlyArray<{created_at: string}>,
  scanSessions: ReadonlyArray<{created_at: string; total_scanned: number}> = [],
  nowDate: Date = new Date(),
): number {
  const currentYear = nowDate.getFullYear();
  const currentMonth = nowDate.getMonth();
  const isThisMonth = (iso: string): boolean => {
    const d = new Date(iso);
    return (
      Number.isFinite(d.getTime()) &&
      d.getFullYear() === currentYear &&
      d.getMonth() === currentMonth
    );
  };
  const itemsThisMonth = scanItems.filter((item) => isThisMonth(item.created_at)).length;
  const sessionsThisMonth = scanSessions
    .filter((sess) => isThisMonth(sess.created_at))
    .reduce((sum, sess) => sum + Math.max(0, sess.total_scanned), 0);
  return Math.max(itemsThisMonth, sessionsThisMonth);
}

export function resolveWorkspaceBillingRecord(workspace: {
  organization: {id: string; plan_tier: PlanTier};
  scanItems: ReadonlyArray<{created_at: string}>;
  scanSessions?: ReadonlyArray<{created_at: string; total_scanned: number}>;
  billing?: OrgBillingRecord | null;
}): OrgBillingRecord {
  if (workspace.billing) {
    return workspace.billing;
  }
  return createDefaultOrgBilling(
    workspace.organization.id,
    toBillingPlanId(workspace.organization.plan_tier),
    countMonthlyScans(workspace.scanItems, workspace.scanSessions),
    0,
  );
}

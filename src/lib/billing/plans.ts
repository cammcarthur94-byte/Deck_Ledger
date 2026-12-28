import type {PlanTier} from '@/src/types/domain';

export type BillingPlanId = 'trial' | 'starter' | 'shop_pro' | 'scale';
export type BillingAddOnId = 'scan_pack_250' | 'scan_pack_1000';
export type BillingInterval = 'monthly' | 'annual';
export type BillingStatus = 'trialing' | 'active' | 'past_due' | 'canceled' | 'expired';

export const EXTRA_SEAT_MONTHLY_PRICE_USD = 8;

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
  channelsLabel: string;
  maxChannels: number | null;
  activeCardsCap: number;
  popular?: boolean;
  features: string[];
}

export interface ScanPackConfig {
  id: BillingAddOnId;
  name: string;
  priceUsd: number;
  bonusScans: number;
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
  updated_at: string;
}

export const MONTHLY_SCAN_CAPS: Record<BillingPlanId, number> = {
  trial: 50,
  starter: 1500,
  shop_pro: 6000,
  scale: 15000,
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
    channelsLabel: '1 channel',
    maxChannels: 1,
    activeCardsCap: 250,
    features: [
      '50 AI card scans (hard cap)',
      '1 team seat · 1 connected channel',
      'Up to 250 active cards',
      'Pull sheets, shelf slots & buylist intake',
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
    channelsLabel: '2 channels',
    maxChannels: 2,
    activeCardsCap: 5000,
    features: [
      '1,500 AI card scans / month',
      '1 team seat · 2 connected channels',
      'Up to 5,000 active cards',
      'Multi-format Pull Sheets & Price Rules',
    ],
  },
  {
    id: 'shop_pro',
    legacyTier: 'pro',
    name: 'Shop Pro',
    tagline: 'For local game stores & growing card shops.',
    monthlyPriceUsd: 49,
    annualMonthlyPriceUsd: 39,
    annualBilledUsd: 468,
    monthlyScanCap: MONTHLY_SCAN_CAPS.shop_pro,
    seats: 3,
    channelsLabel: 'All channels',
    maxChannels: null,
    activeCardsCap: 25000,
    popular: true,
    features: [
      '6,000 AI card scans / month',
      '3 team seats · All 4 channels (eBay, Shopify, Square, Wix)',
      'Up to 25,000 active cards',
      'Mobile QR live scan, Scan & Sift & Shop Analytics',
    ],
  },
  {
    id: 'scale',
    legacyTier: 'business',
    name: 'Scale',
    tagline: 'For multi-counter shops & high-volume breakers.',
    monthlyPriceUsd: 99,
    annualMonthlyPriceUsd: 79,
    annualBilledUsd: 948,
    monthlyScanCap: MONTHLY_SCAN_CAPS.scale,
    seats: 10,
    channelsLabel: 'All channels',
    maxChannels: null,
    activeCardsCap: 100000,
    features: [
      '15,000 AI card scans / month',
      '10 team seats · All channels + priority sync',
      'Up to 100,000 active cards',
      'Full team audit log & workspace CSV exports',
    ],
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

export const STRIPE_PRICE_ENV_KEYS = {
  starter: {
    monthly: 'STRIPE_PRICE_STARTER_MONTHLY',
    annual: 'STRIPE_PRICE_STARTER_ANNUAL',
  },
  shop_pro: {
    monthly: 'STRIPE_PRICE_SHOP_PRO_MONTHLY',
    annual: 'STRIPE_PRICE_SHOP_PRO_ANNUAL',
  },
  scale: {
    monthly: 'STRIPE_PRICE_SCALE_MONTHLY',
    annual: 'STRIPE_PRICE_SCALE_ANNUAL',
  },
  scan_pack_250: 'STRIPE_PRICE_SCAN_PACK_250',
  scan_pack_1000: 'STRIPE_PRICE_SCAN_PACK_1000',
} as const;

export function getBillingPlanConfig(planId: BillingPlanId | string | null | undefined): BillingPlanConfig {
  return BILLING_PLANS.find((p) => p.id === planId) ?? BILLING_PLANS[1];
}

export function toBillingPlanId(planTier: PlanTier | BillingPlanId | string | null | undefined): BillingPlanId {
  if (planTier === 'trial' || planTier === 'starter' || planTier === 'shop_pro' || planTier === 'scale') {
    return planTier;
  }
  if (planTier === 'pro') return 'shop_pro';
  if (planTier === 'business') return 'scale';
  return 'starter';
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

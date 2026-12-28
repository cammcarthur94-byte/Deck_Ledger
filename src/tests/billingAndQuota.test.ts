import {renderToStaticMarkup} from 'react-dom/server';
import {beforeEach, describe, expect, it} from 'vitest';
import {ScanQuotaBanner} from '@/src/components/billing/ScanQuotaBanner';
import {
  createDefaultOrgBilling,
  getBillingUsageSummary,
  MONTHLY_SCAN_CAPS,
  resolveWorkspaceBillingRecord,
  SCAN_PACK_ADDON,
} from '@/src/lib/billing/plans';
import {
  consumeOrgScanQuota,
  getInMemoryOrgBilling,
  processStripeWebhookEvent,
  refundOrgScanQuota,
  resetBillingQuotaStoreForTest,
  seedOrgBillingForTest,
} from '@/src/lib/billing/serverQuota';

describe('Billing Lifecycle, Pricing & Atomic Scan Quota', () => {
  beforeEach(() => {
    resetBillingQuotaStoreForTest();
  });

  it('1. consumes monthly quota first, spills over to bonus_scans_balance, and blocks at 0 remaining', async () => {
    const orgId = 'org-quota-spill';
    seedOrgBillingForTest(
      createDefaultOrgBilling(orgId, 'trial', MONTHLY_SCAN_CAPS.trial - 1, 2),
    );

    // 50th monthly scan
    const r1 = await consumeOrgScanQuota({orgId, planTier: 'trial'});
    expect(r1.allowed).toBe(true);
    expect(r1.source).toBe('monthly');
    expect(r1.scans_used).toBe(MONTHLY_SCAN_CAPS.trial);
    expect(r1.bonus_balance).toBe(2);

    // Spillover to bonus scan #1
    const r2 = await consumeOrgScanQuota({orgId, planTier: 'trial'});
    expect(r2.allowed).toBe(true);
    expect(r2.source).toBe('bonus');
    expect(r2.bonus_balance).toBe(1);

    // Spillover to bonus scan #2
    const r3 = await consumeOrgScanQuota({orgId, planTier: 'trial'});
    expect(r3.allowed).toBe(true);
    expect(r3.source).toBe('bonus');
    expect(r3.bonus_balance).toBe(0);

    // Blocked when both monthly and bonus are exhausted
    const r4 = await consumeOrgScanQuota({orgId, planTier: 'trial'});
    expect(r4.allowed).toBe(false);
    expect(r4.source).toBe('none');

    // Refunding restores the consumed unit cleanly
    await refundOrgScanQuota({orgId, source: 'bonus'});
    const afterRefund = getInMemoryOrgBilling(orgId);
    expect(afterRefund?.bonus_scans_balance).toBe(1);
  });

  it('2. prevents concurrent scan requests near the cap from overshooting the limit', async () => {
    const orgId = 'org-concurrent-cap';
    seedOrgBillingForTest(
      createDefaultOrgBilling(orgId, 'trial', MONTHLY_SCAN_CAPS.trial - 3, 0),
    );

    const results = await Promise.all(
      Array.from({length: 6}, () => consumeOrgScanQuota({orgId, planTier: 'trial'})),
    );

    const allowedCount = results.filter((r) => r.allowed).length;
    const blockedCount = results.filter((r) => !r.allowed).length;
    expect(allowedCount).toBe(3);
    expect(blockedCount).toBe(3);
    expect(getInMemoryOrgBilling(orgId)?.scans_used_this_period).toBe(MONTHLY_SCAN_CAPS.trial);
  });

  it('3. ignores duplicate Stripe webhook event IDs idempotently without double-crediting scan packs', async () => {
    const orgId = 'org-webhook-idemp';
    seedOrgBillingForTest(createDefaultOrgBilling(orgId, 'starter', 100, 0));

    const event = {
      id: 'evt_pack_123',
      type: 'checkout.session.completed',
      data: {
        object: {
          mode: 'payment',
          metadata: {
            org_id: orgId,
            purchase_type: 'scan_pack_250',
          },
        },
      },
    };

    const first = await processStripeWebhookEvent({event});
    expect(first.duplicate).toBe(false);
    expect(first.handled).toBe(true);
    expect(getInMemoryOrgBilling(orgId)?.bonus_scans_balance).toBe(SCAN_PACK_ADDON.bonusScans);

    const retry = await processStripeWebhookEvent({event});
    expect(retry.duplicate).toBe(true);
    expect(retry.handled).toBe(false);
    expect(getInMemoryOrgBilling(orgId)?.bonus_scans_balance).toBe(SCAN_PACK_ADDON.bonusScans);
  });

  it('4. resets scans_used_this_period to 0 on period rollover while preserving bonus_scans_balance', async () => {
    const orgId = 'org-period-rollover';
    const initial = createDefaultOrgBilling(orgId, 'starter', 1450, 250);
    initial.current_period_start = '2026-11-01T00:00:00.000Z';
    seedOrgBillingForTest(initial);

    const nextPeriodStartSec = Math.floor(Date.parse('2026-12-01T00:00:00.000Z') / 1000);
    const nextPeriodEndSec = Math.floor(Date.parse('2027-01-01T00:00:00.000Z') / 1000);

    await processStripeWebhookEvent({
      event: {
        id: 'evt_sub_rollover_1',
        type: 'customer.subscription.updated',
        data: {
          object: {
            id: 'sub_123',
            customer: 'cus_123',
            status: 'active',
            current_period_start: nextPeriodStartSec,
            current_period_end: nextPeriodEndSec,
            cancel_at_period_end: false,
            metadata: {
              org_id: orgId,
              plan_id: 'starter',
            },
          },
        },
      },
    });

    const updated = getInMemoryOrgBilling(orgId);
    expect(updated?.scans_used_this_period).toBe(0);
    expect(updated?.bonus_scans_balance).toBe(250);
  });

  it('5. renders 80% warning and 100% pause banners cleanly while keeping shop data accessible', () => {
    const at80 = createDefaultOrgBilling('org-ui-80', 'starter', 1200, 0);
    const summary80 = getBillingUsageSummary(at80);
    expect(summary80.isAt80Pct).toBe(true);
    expect(summary80.isPaused).toBe(false);

    const html80 = renderToStaticMarkup(
      ScanQuotaBanner({
        billing: at80,
        onBuyScanPack: () => {},
        onUpgradePlan: () => {},
      }),
    );
    expect(html80).toContain('80%');
    expect(html80).toContain('Buy 250 Scans ($5)');

    const at100 = createDefaultOrgBilling('org-ui-100', 'starter', 1500, 0);
    const summary100 = getBillingUsageSummary(at100);
    expect(summary100.isAt100Pct).toBe(true);
    expect(summary100.isPaused).toBe(true);

    const html100 = renderToStaticMarkup(
      ScanQuotaBanner({
        billing: at100,
        onBuyScanPack: () => {},
        onUpgradePlan: () => {},
      }),
    );
    expect(html100).toContain('new AI scans are paused');
    expect(html100).toContain('existing inventory, orders, Pull Sheets, and analytics remain fully accessible');
  });

  it('6. syncs non-Stripe trial org_billing from organizations.plan_tier when consume_scan_quota rejects', async () => {
    let orgBillingPlan = 'trial';
    let orgBillingStatus = 'expired';
    const upserts: Array<Record<string, unknown>> = [];

    const mockSupabase = {
      rpc: async (fnName: string) => {
        if (fnName !== 'consume_scan_quota') {
          return {data: null, error: new Error('unexpected rpc')};
        }
        if (orgBillingPlan === 'trial' || orgBillingStatus !== 'active') {
          return {
            data: {
              allowed: false,
              source: 'none',
              scans_used: 35,
              monthly_cap: 50,
              bonus_balance: 0,
              usage_pct: 70,
            },
            error: null,
          };
        }
        return {
          data: {
            allowed: true,
            source: 'monthly',
            scans_used: 36,
            monthly_cap: MONTHLY_SCAN_CAPS.scale,
            bonus_balance: 0,
            usage_pct: 0,
          },
          error: null,
        };
      },
      from: (table: string) => {
        if (table === 'organizations') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {plan_tier: 'business', billing_status: 'active'},
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'org_billing') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    plan_id: orgBillingPlan,
                    status: orgBillingStatus,
                    stripe_subscription_id: null,
                  },
                  error: null,
                }),
              }),
            }),
            upsert: async (payload: Record<string, unknown>) => {
              upserts.push(payload);
              orgBillingPlan = String(payload.plan_id ?? orgBillingPlan);
              orgBillingStatus = String(payload.status ?? orgBillingStatus);
              return {error: null};
            },
          };
        }
        throw new Error(`unexpected table ${table}`);
      },
    };

    const result = await consumeOrgScanQuota({
      orgId: 'org-business-sync',
      planTier: 'business',
      supabase: mockSupabase as never,
    });

    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({
      org_id: 'org-business-sync',
      plan_id: 'scale',
      status: 'active',
    });
    expect(result.allowed).toBe(true);
    expect(result.monthly_cap).toBe(MONTHLY_SCAN_CAPS.scale);
    expect(result.scans_used).toBe(36);
  });

  it('7. resolveWorkspaceBillingRecord counts only current-month scans when billing row is absent', () => {
    const now = new Date();
    const thisMonthIso = new Date(now.getFullYear(), now.getMonth(), 2).toISOString();
    const lastMonthIso = new Date(now.getFullYear(), now.getMonth() - 1, 15).toISOString();

    const record = resolveWorkspaceBillingRecord({
      organization: {id: 'org-1', plan_tier: 'business'},
      scanItems: [
        {created_at: thisMonthIso},
        {created_at: lastMonthIso},
        {created_at: lastMonthIso},
      ],
      scanSessions: [],
    });

    expect(record.plan_id).toBe('scale');
    expect(record.scans_used_this_period).toBe(1);
  });
});

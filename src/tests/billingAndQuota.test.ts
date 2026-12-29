import {act, createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {InventoryQuotaBanner} from '@/src/components/billing/InventoryQuotaBanner';
import {ScanQuotaBanner} from '@/src/components/billing/ScanQuotaBanner';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {ScanAndWorkspaceViews} from '@/src/components/views/ScanAndWorkspaceViews';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {
  checkMarketplaceSyncLimit,
  createDefaultOrgBilling,
  getBillingUsageSummary,
  getInventoryUsageSummary,
  getPlanEntitlements,
  MONTHLY_SCAN_CAPS,
  resolveWorkspaceBillingRecord,
  SCAN_PACK_ADDON,
} from '@/src/lib/billing/plans';
import {
  checkOrgInventoryLimit,
  checkOrgMarketplaceSyncLimit,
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
    const at80 = createDefaultOrgBilling('org-ui-80', 'starter', 2400, 0);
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

    const at100 = createDefaultOrgBilling('org-ui-100', 'starter', 3000, 0);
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
            monthly_cap: MONTHLY_SCAN_CAPS.store,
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
      plan_id: 'store',
      status: 'active',
    });
    expect(result.allowed).toBe(true);
    expect(result.monthly_cap).toBe(MONTHLY_SCAN_CAPS.store);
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

    expect(record.plan_id).toBe('store');
    expect(record.scans_used_this_period).toBe(1);
  });

  it('8. computes 4-tier entitlements (25k / 75k / unlimited / unlimited, 2 / 4 / all / all + priority) and stackable +50k inventory packs', async () => {
    const starter = getPlanEntitlements({plan_id: 'starter', inventory_pack_qty: 0});
    expect(starter.inventoryLimit).toBe(25000);
    expect(starter.monthlyScans).toBe(3000);
    expect(starter.seatLimit).toBe(1);
    expect(starter.marketplaces).toBe(2);
    expect(starter.prioritySync).toBe(false);

    const pro = getPlanEntitlements({plan_id: 'shop_pro', inventory_pack_qty: 0});
    expect(pro.inventoryLimit).toBe(75000);
    expect(pro.monthlyScans).toBe(8000);
    expect(pro.seatLimit).toBe(3);
    expect(pro.marketplaces).toBe(4);
    expect(pro.prioritySync).toBe(false);

    const store = getPlanEntitlements({plan_id: 'store', inventory_pack_qty: 0});
    expect(store.inventoryLimit).toBeNull();
    expect(store.monthlyScans).toBe(20000);
    expect(store.seatLimit).toBe(8);
    expect(store.marketplaces).toBe('all');
    expect(store.prioritySync).toBe(false);

    const scale = getPlanEntitlements({plan_id: 'scale', inventory_pack_qty: 0});
    expect(scale.inventoryLimit).toBeNull();
    expect(scale.monthlyScans).toBe(50000);
    expect(scale.seatLimit).toBe(15);
    expect(scale.marketplaces).toBe('all');
    expect(scale.prioritySync).toBe(true);

    // Pro (75k) + qty 2 inventory_pack_50k = 175k effective limit
    const stacked = getPlanEntitlements({
      plan_id: 'shop_pro',
      inventory_pack_qty: 2,
    });
    expect(stacked.baseInventoryLimit).toBe(75000);
    expect(stacked.inventoryLimit).toBe(175000);

    // Unlimited plans remain unlimited regardless of inventory count
    const unlimitedSummary = getInventoryUsageSummary(
      createDefaultOrgBilling('org-unlimited', 'store', 0, 0),
      1_500_000,
    );
    expect(unlimitedSummary.limit).toBeNull();
    expect(unlimitedSummary.isAtLimit).toBe(false);
    expect(unlimitedSummary.isAt90Pct).toBe(false);

    // Stripe webhook for inventory_pack_50k updates inventory_pack_qty without clobbering plan_id
    const orgId = 'org-stack-test';
    seedOrgBillingForTest(createDefaultOrgBilling(orgId, 'shop_pro', 100, 0));
    await processStripeWebhookEvent({
      event: {
        id: 'evt_inv_pack_1',
        type: 'customer.subscription.created',
        data: {
          object: {
            id: 'sub_inv_1',
            customer: 'cus_inv_1',
            status: 'active',
            items: {data: [{quantity: 2}]},
            metadata: {
              org_id: orgId,
              purchase_type: 'inventory_pack_50k',
              inventory_pack_qty: '2',
            },
          },
        },
      },
    });
    const updated = getInMemoryOrgBilling(orgId);
    expect(updated?.plan_id).toBe('shop_pro');
    expect(updated?.inventory_pack_qty).toBe(2);
  });

  it('9. triggers 90% inventory warning banner on capped plans, enforces limits server-side, and never blocks unlimited plans', async () => {
    const proBilling = createDefaultOrgBilling('org-90pct', 'shop_pro', 0, 0);
    const summary90 = getInventoryUsageSummary(proBilling, 67500);
    expect(summary90.isAt90Pct).toBe(true);
    expect(summary90.isAtLimit).toBe(false);

    const html90 = renderToStaticMarkup(
      InventoryQuotaBanner({
        billing: proBilling,
        currentInventoryCount: 67500,
        compact: true,
        onUpgradePlan: () => {},
        onAddInventoryPack: () => {},
      }),
    );
    expect(html90).toContain('67,500 of 75,000 inventory slots');
    expect(html90).toContain('upgrade to Scale or add +50k slots');

    // Server-side limit enforcement using real org_billing + inventory_items count
    const fakeSupabase = {
      from: (table: string) => {
        if (table === 'org_billing') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {plan_id: 'shop_pro', inventory_pack_qty: 1},
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'organizations') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {plan_tier: 'pro'},
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'inventory_items') {
          return {
            select: () => ({
              eq: () => ({
                is: async () => ({
                  count: 124998,
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`unexpected table ${table}`);
      },
    };

    // 124,998 + 2 <= 125,000 (allowed)
    const allowedRes = await checkOrgInventoryLimit({
      orgId: 'org-server-limit',
      additionalItems: 2,
      supabase: fakeSupabase as never,
    });
    expect(allowedRes.allowed).toBe(true);
    expect(allowedRes.limit).toBe(125000);

    // 124,998 + 5 > 125,000 (blocked with 403)
    const blockedRes = await checkOrgInventoryLimit({
      orgId: 'org-server-limit',
      additionalItems: 5,
      supabase: fakeSupabase as never,
    });
    expect(blockedRes.allowed).toBe(false);
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.code).toBe('INVENTORY_LIMIT_REACHED');

    // Unlimited plan (scale) never blocks even at high counts
    const fakeUnlimitedSupabase = {
      from: (table: string) => {
        if (table === 'org_billing') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {plan_id: 'scale', inventory_pack_qty: 0},
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'organizations') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {plan_tier: 'scale'},
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'inventory_items') {
          return {
            select: () => ({
              eq: () => ({
                is: async () => ({
                  count: 500000,
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`unexpected table ${table}`);
      },
    };
    const unlimitedRes = await checkOrgInventoryLimit({
      orgId: 'org-unlimited-server',
      additionalItems: 250,
      supabase: fakeUnlimitedSupabase as never,
    });
    expect(unlimitedRes.allowed).toBe(true);
    expect(unlimitedRes.limit).toBeNull();
  });

  it('10. enforces live marketplace sync limits (2 / 4 / all) while allowing reconnection of active platforms', async () => {
    // Starter allows 2 live marketplaces
    const starterAllow2nd = checkMarketplaceSyncLimit({
      billing: {plan_id: 'starter'},
      connectedPlatforms: ['ebay'],
      targetPlatform: 'shopify',
    });
    expect(starterAllow2nd.allowed).toBe(true);

    // Reconnecting an already-connected platform is allowed even at cap
    const starterReconnect = checkMarketplaceSyncLimit({
      billing: {plan_id: 'starter'},
      connectedPlatforms: ['ebay', 'shopify'],
      targetPlatform: 'ebay',
    });
    expect(starterReconnect.allowed).toBe(true);

    // Adding a 3rd live marketplace on Starter is blocked
    const starterBlock3rd = checkMarketplaceSyncLimit({
      billing: {plan_id: 'starter'},
      connectedPlatforms: ['ebay', 'shopify'],
      targetPlatform: 'square',
    });
    expect(starterBlock3rd.allowed).toBe(false);
    expect(starterBlock3rd.error).toContain('up to 2 live synced marketplaces');
    expect(starterBlock3rd.error).toContain('CSV exports & templates remain available');

    // Pro allows 4 live marketplaces and blocks a 5th
    const proAllow4th = checkMarketplaceSyncLimit({
      billing: {plan_id: 'shop_pro'},
      connectedPlatforms: ['ebay', 'shopify', 'square'],
      targetPlatform: 'wix',
    });
    expect(proAllow4th.allowed).toBe(true);

    const proBlock5th = checkMarketplaceSyncLimit({
      billing: {plan_id: 'shop_pro'},
      connectedPlatforms: ['ebay', 'shopify', 'square', 'wix'],
      targetPlatform: 'mana_pool',
    });
    expect(proBlock5th.allowed).toBe(false);
    expect(proBlock5th.limit).toBe(4);

    // Store & Scale allow all marketplaces
    const storeAll = checkMarketplaceSyncLimit({
      billing: {plan_id: 'store'},
      connectedPlatforms: ['ebay', 'shopify', 'square', 'wix', 'mana_pool', 'woocommerce'],
      targetPlatform: 'tcgplayer',
    });
    expect(storeAll.allowed).toBe(true);
    expect(storeAll.limit).toBeNull();

    // Server-side check via Supabase
    const fakeSupabase = {
      from: (table: string) => {
        if (table === 'org_billing') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({data: {plan_id: 'starter'}, error: null}),
              }),
            }),
          };
        }
        if (table === 'organizations') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({data: {plan_tier: 'starter'}, error: null}),
              }),
            }),
          };
        }
        if (table === 'marketplace_connections') {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({
                  data: [{platform: 'ebay'}, {platform: 'shopify'}],
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`unexpected table ${table}`);
      },
    };
    const serverBlocked = await checkOrgMarketplaceSyncLimit({
      orgId: 'org-sync-cap',
      targetPlatform: 'wix',
      supabase: fakeSupabase as never,
    });
    expect(serverBlocked.allowed).toBe(false);
    expect(serverBlocked.status).toBe(403);
    expect(serverBlocked.code).toBe('MARKETPLACE_SYNC_LIMIT_REACHED');
  });

  it('11. Settings -> Billing routes live Supabase plan clicks through checkout/portal instead of direct onChangePlan', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onChangePlan = vi.fn(async () => {});
    const onStartPlanCheckout = vi.fn(async () => {});
    const workspace = createDemoWorkspace();
    workspace.organization.plan_tier = 'starter';
    workspace.billing = createDefaultOrgBilling(workspace.organization.id, 'starter', 0, 0);

    act(() => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(ScanAndWorkspaceViews, {
            view: 'settings',
            settingsTab: 'billing',
            workspace,
            categories: ['Pokémon'],
            runtimeMode: 'supabase',
            onCreateScanSession: async () => {},
            onCommitScanItem: async () => {},
            onUpdateOrgName: async () => {},
            onUpdateOrgCurrency: async () => {},
            onChangePlan,
            onStartPlanCheckout,
            onAddCustomCategory: () => {},
          }),
        ),
      );
    });

    const upgradeProBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Upgrade to Pro'),
    );
    expect(upgradeProBtn).toBeDefined();
    act(() => {
      upgradeProBtn!.click();
    });

    expect(onStartPlanCheckout).toHaveBeenCalledWith('shop_pro');
    expect(onChangePlan).not.toHaveBeenCalled();

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});

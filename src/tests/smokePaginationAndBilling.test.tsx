import type {SupabaseClient} from '@supabase/supabase-js';
import type {Request, Response} from 'express';
import {act, createElement, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {InventoryViews} from '@/src/components/views/InventoryViews';
import {ScanAndWorkspaceViews} from '@/src/components/views/ScanAndWorkspaceViews';
import {
  checkMarketplaceSyncLimit,
  createDefaultOrgBilling,
} from '@/src/lib/billing/plans';
import {
  processStripeWebhookEvent,
  resetBillingQuotaStoreForTest,
} from '@/src/lib/billing/serverQuota';
import {runCsvExport} from '@/src/lib/csv/csvExporter';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {
  INVENTORY_ITEMS_LIST_COLUMNS,
  loadMoreInventoryItems,
  loadTenantWorkspace,
  WORKSPACE_INITIAL_PAGE_SIZE,
} from '@/src/lib/workspaceDb';
import type {InventoryItem} from '@/src/types/domain';

const mockGetServiceSupabase = vi.fn();
const mockGetSupabaseClient = vi.fn();

vi.mock('@/src/lib/marketplaces/serverClient', async () => {
  const actual = await vi.importActual<typeof import('@/src/lib/marketplaces/serverClient')>(
    '@/src/lib/marketplaces/serverClient',
  );
  return {
    ...actual,
    getServiceSupabase: () => mockGetServiceSupabase(),
  };
});

vi.mock('@/src/lib/supabaseClient', async () => {
  const actual = await vi.importActual<typeof import('@/src/lib/supabaseClient')>(
    '@/src/lib/supabaseClient',
  );
  return {
    ...actual,
    getSupabaseClient: () => mockGetSupabaseClient(),
  };
});

import scanHandler from '@/server-api/scan';

function makeInventoryRow(index: number, deletedAt: string | null = null): InventoryItem {
  const ts = new Date(Date.UTC(2026, 11, 29, 0, 0, 0) - index * 1000).toISOString();
  return {
    id: `inv-${String(index).padStart(4, '0')}`,
    org_id: 'org-smoke-650',
    sku: `SKU-${index}`,
    category: 'Pokémon',
    title: `Smoke Card ${index}`,
    set_name: 'Base Set',
    card_number: String((index % 150) + 1),
    condition: 'NM',
    finish: 'Regular',
    grading_company: null,
    grade_value: null,
    quantity: 1,
    is_bulk: false,
    cost_basis: 1,
    market_price: 5,
    list_price: 5,
    location_id: null,
    location_slot: null,
    image_url: null,
    status: 'in_stock',
    notes: '',
    deleted_at: deletedAt,
    created_at: ts,
    updated_at: ts,
  };
}

function createMockRes() {
  const state: {statusCode: number; body: unknown} = {statusCode: 200, body: null};
  const res = {
    setHeader() {},
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
  } as unknown as Response;
  return {res, state};
}

describe('Smoke Suite: >500 Inventory Pagination, CSV Export & Live Billing Flows', () => {
  beforeEach(() => {
    resetBillingQuotaStoreForTest();
    vi.clearAllMocks();
    mockGetServiceSupabase.mockReturnValue(null);
    mockGetSupabaseClient.mockReturnValue(null);
  });

  it('1. paginates 650 active inventory rows (ignoring soft-deleted), loads remaining 150 via keyset cursor, updates InventoryViews UI, and exports all 650 rows in CSV Hub', async () => {
    const activeRows = Array.from({length: 650}, (_, idx) => makeInventoryRow(idx));
    const softDeletedRows = Array.from({length: 5}, (_, idx) =>
      makeInventoryRow(9000 + idx, '2026-12-28T00:00:00.000Z'),
    );
    const allRows = [...activeRows, ...softDeletedRows];

    const selectsSeen: Array<{table: string; cols: string}> = [];
    let rangeCalled = false;

    const makeMockSupabase = () =>
      ({
        from: (table: string) => {
          let isDeletedNull = false;
          let orFilter = '';
          let limitVal = 1000;
          let selectOpts: {count?: string} | undefined;
          let gtId = '';

          const execQuery = () => {
            if (table !== 'inventory_items') {
              return Promise.resolve({data: [], error: null});
            }
            let filtered = allRows.filter((r) => (isDeletedNull ? r.deleted_at === null : true));
            const totalCount = filtered.length;

            if (orFilter) {
              const match = orFilter.match(
                /created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)/,
              );
              if (match) {
                const [, cAt, , cId] = match;
                filtered = filtered.filter(
                  (r) => r.created_at < cAt || (r.created_at === cAt && r.id < cId),
                );
              }
            }
            if (gtId) {
              filtered = filtered.filter((r) => r.id > gtId);
            }

            const sliced = filtered.slice(0, limitVal);
            return Promise.resolve({
              data: sliced,
              ...(selectOpts?.count === 'exact' ? {count: totalCount} : {}),
              error: null,
            });
          };

          const chain = {
            select: (cols: string, opts?: {count?: string}) => {
              selectsSeen.push({table, cols});
              selectOpts = opts;
              return chain;
            },
            eq: () => chain,
            is: (_col: string, val: unknown) => {
              if (val === null) isDeletedNull = true;
              return chain;
            },
            or: (expr: string) => {
              orFilter = expr;
              return chain;
            },
            gt: (_col: string, val: string) => {
              gtId = val;
              return chain;
            },
            order: () => chain,
            range: () => {
              rangeCalled = true;
              return chain;
            },
            limit: (n: number) => {
              limitVal = n;
              return execQuery();
            },
            single: () =>
              Promise.resolve({
                data: {
                  id: 'org-smoke-650',
                  name: 'Smoke Shop',
                  slug: 'smoke-shop',
                  plan_tier: 'pro',
                  billing_status: 'active',
                  currency: 'USD',
                  created_by: 'u-1',
                  created_at: '2026-12-01T00:00:00.000Z',
                  updated_at: '2026-12-01T00:00:00.000Z',
                },
                error: null,
              }),
            then: (resolve: (val: {data: unknown[]; error: null}) => void) =>
              execQuery().then(resolve as never),
          };
          return chain;
        },
      }) as unknown as SupabaseClient;

    const sb = makeMockSupabase();
    const ws = await loadTenantWorkspace('org-smoke-650', sb);

    expect(ws.inventoryItems).toHaveLength(WORKSPACE_INITIAL_PAGE_SIZE);
    expect(ws.inventoryTotalCount).toBe(650);
    expect(rangeCalled).toBe(false);

    const invSelect = selectsSeen.find((s) => s.table === 'inventory_items');
    expect(invSelect?.cols).toBe(INVENTORY_ITEMS_LIST_COLUMNS);
    expect(invSelect?.cols).not.toBe('*');

    const lastPage1 = ws.inventoryItems[ws.inventoryItems.length - 1];
    const page2 = await loadMoreInventoryItems({
      orgId: 'org-smoke-650',
      cursorCreatedAt: lastPage1.created_at,
      cursorId: lastPage1.id,
      client: sb,
    });
    expect(page2).toHaveLength(150);
    const combinedIds = new Set([...ws.inventoryItems, ...page2].map((r) => r.id));
    expect(combinedIds.size).toBe(650);

    // Render InventoryViews and click Load More
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    function Harness() {
      const [workspaceState, setWorkspaceState] = useState(ws);
      return createElement(
        ToastProvider,
        null,
        createElement(InventoryViews, {
          view: 'inventory',
          workspace: workspaceState,
          categories: ['Pokémon'],
          onOpenAddModal: () => {},
          onUpdateInventoryItem: async () => {},
          onDeleteInventoryItem: async () => {},
          onAllocateNextSlot: async () => 'A-001',
          onCreateLocation: async () => {},
          onUpdateLocation: async () => {},
          onDeleteLocation: async () => {},
          onMergeDuplicateGroup: async () => {},
          onImportCsvRows: async () => {},
          onLoadMoreInventory: async () => {
            setWorkspaceState((prev) => ({
              ...prev,
              inventoryItems: [...prev.inventoryItems, ...page2],
            }));
          },
        }),
      );
    }

    act(() => {
      root.render(createElement(Harness));
    });

    expect(container.textContent).toContain('Showing 500 of 650 items');
    const loadMoreBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Load More'),
    );
    expect(loadMoreBtn).toBeDefined();

    await act(async () => {
      loadMoreBtn!.click();
    });

    // After loading all 650 rows, Load More banner disappears
    expect(container.textContent).not.toContain('Load More');

    act(() => {
      root.unmount();
    });
    container.remove();

    // Verify /csv-center exporter exports all 650 active rows without image_url or range()
    mockGetSupabaseClient.mockReturnValue(sb);
    const csvRes = await runCsvExport({
      mode: 'supabase',
      workspace: ws,
      dataset: 'inventory',
      filters: {},
    });
    expect(csvRes.rowCount).toBe(650);
    expect(csvRes.csvText).not.toContain('data:image/');
    expect(rangeCalled).toBe(false);
  });

  it('2. Settings -> Billing routes live Supabase clicks through Checkout/Portal and Demo clicks through onChangePlan', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const onChangePlan = vi.fn(async () => {});
    const onStartPlanCheckout = vi.fn(async () => {});
    const onOpenBillingPortal = vi.fn(async () => {});

    const wsNoStripe = createDemoWorkspace();
    wsNoStripe.organization.plan_tier = 'starter';
    wsNoStripe.billing = createDefaultOrgBilling(wsNoStripe.organization.id, 'starter', 0, 0);

    // Live Supabase mode without existing Stripe customer -> onStartPlanCheckout
    act(() => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(ScanAndWorkspaceViews, {
            view: 'settings',
            settingsTab: 'billing',
            workspace: wsNoStripe,
            categories: ['Pokémon'],
            runtimeMode: 'supabase',
            onCreateScanSession: async () => {},
            onCommitScanItem: async () => {},
            onUpdateOrgName: async () => {},
            onUpdateOrgCurrency: async () => {},
            onChangePlan,
            onStartPlanCheckout,
            onOpenBillingPortal,
            onAddCustomCategory: () => {},
          }),
        ),
      );
    });

    const upgradeProBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Upgrade to Pro'),
    );
    act(() => {
      upgradeProBtn!.click();
    });
    expect(onStartPlanCheckout).toHaveBeenCalledWith('shop_pro');
    expect(onChangePlan).not.toHaveBeenCalled();

    // Live Supabase mode WITH existing Stripe customer -> onOpenBillingPortal
    const wsWithStripe = createDemoWorkspace();
    wsWithStripe.organization.plan_tier = 'starter';
    wsWithStripe.billing = {
      ...createDefaultOrgBilling(wsWithStripe.organization.id, 'starter', 0, 0),
      stripe_customer_id: 'cus_smoke_123',
      stripe_subscription_id: 'sub_smoke_123',
    };

    act(() => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(ScanAndWorkspaceViews, {
            view: 'settings',
            settingsTab: 'billing',
            workspace: wsWithStripe,
            categories: ['Pokémon'],
            runtimeMode: 'supabase',
            onCreateScanSession: async () => {},
            onCommitScanItem: async () => {},
            onUpdateOrgName: async () => {},
            onUpdateOrgCurrency: async () => {},
            onChangePlan,
            onStartPlanCheckout,
            onOpenBillingPortal,
            onAddCustomCategory: () => {},
          }),
        ),
      );
    });

    const upgradeStoreBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Upgrade to Store'),
    );
    act(() => {
      upgradeStoreBtn!.click();
    });
    expect(onOpenBillingPortal).toHaveBeenCalledTimes(1);
    expect(onChangePlan).not.toHaveBeenCalled();

    // Demo mode -> calls onChangePlan directly without Stripe
    act(() => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(ScanAndWorkspaceViews, {
            view: 'settings',
            settingsTab: 'billing',
            workspace: wsNoStripe,
            categories: ['Pokémon'],
            runtimeMode: 'demo',
            onCreateScanSession: async () => {},
            onCommitScanItem: async () => {},
            onUpdateOrgName: async () => {},
            onUpdateOrgCurrency: async () => {},
            onChangePlan,
            onStartPlanCheckout,
            onOpenBillingPortal,
            onAddCustomCategory: () => {},
          }),
        ),
      );
    });

    const switchProBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Switch to Pro'),
    );
    act(() => {
      switchProBtn!.click();
    });
    expect(onChangePlan).toHaveBeenCalledWith('pro');

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('3. deduplicates Stripe webhook replays on 23505, enforces starter 2-channel live sync cap while allowing CSV exports, and ignores spoofed scan quota fields', async () => {
    // Webhook 23505 deduplication
    const seenEventIds = new Set<string>();
    let bonusCredited = 0;
    const fakeWebhookSupabase = {
      from: (table: string) => {
        if (table === 'billing_webhook_events') {
          return {
            insert: async (row: {stripe_event_id: string}) => {
              if (seenEventIds.has(row.stripe_event_id)) {
                return {error: {code: '23505', message: 'duplicate key value'}};
              }
              seenEventIds.add(row.stripe_event_id);
              return {error: null};
            },
          };
        }
        throw new Error(`unexpected table ${table}`);
      },
      rpc: async (fn: string, args: {p_scans: number}) => {
        if (fn === 'credit_bonus_scans') {
          bonusCredited += args.p_scans;
        }
        return {data: null, error: null};
      },
    } as unknown as SupabaseClient;

    const evt = {
      id: 'evt_smoke_dedup_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          mode: 'payment',
          metadata: {org_id: 'org-smoke', purchase_type: 'scan_pack_250'},
        },
      },
    };
    const first = await processStripeWebhookEvent({event: evt, supabase: fakeWebhookSupabase});
    const replay = await processStripeWebhookEvent({event: evt, supabase: fakeWebhookSupabase});
    expect(first).toEqual({duplicate: false, handled: true});
    expect(replay).toEqual({duplicate: true, handled: false});
    expect(bonusCredited).toBe(250);

    // Starter 2-channel live sync cap vs unlocked CSV Hub export
    const syncBlocked = checkMarketplaceSyncLimit({
      billing: {plan_id: 'starter'},
      connectedPlatforms: ['ebay', 'shopify'],
      targetPlatform: 'square',
    });
    expect(syncBlocked.allowed).toBe(false);
    expect(syncBlocked.error).toContain('Upgrade your plan');

    const demoWs = createDemoWorkspace();
    demoWs.organization.plan_tier = 'starter';
    const thirdChannelCsv = await runCsvExport({
      mode: 'demo',
      workspace: demoWs,
      dataset: 'marketplace',
      filters: {},
    });
    expect(thirdChannelCsv.rowCount).toBeGreaterThan(0);

    // POST /api/scan ignores spoofed planTier & remainingScans and uses consume_scan_quota RPC
    let rpcCalled = false;
    const fakeScanSupabase = {
      auth: {
        getUser: async () => ({data: {user: {id: 'user-smoke'}}, error: null}),
      },
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () =>
                table === 'org_members' ? {data: {role: 'owner'}, error: null} : {data: null},
            }),
            maybeSingle: async () => ({
              data: {plan_tier: 'starter', billing_status: 'active'},
              error: null,
            }),
          }),
        }),
      }),
      rpc: async (fn: string) => {
        if (fn === 'consume_scan_quota') {
          rpcCalled = true;
          return {
            data: {
              allowed: false,
              source: 'none',
              scans_used: 3000,
              monthly_cap: 3000,
              bonus_balance: 0,
              usage_pct: 100,
            },
            error: null,
          };
        }
        return {data: null, error: null};
      },
    };
    mockGetServiceSupabase.mockReturnValue(fakeScanSupabase);

    const {res, state} = createMockRes();
    await scanHandler(
      {
        method: 'POST',
        headers: {authorization: 'Bearer valid-jwt'},
        body: {
          orgId: 'org-smoke',
          planTier: 'scale',
          remainingScans: 99999,
          crops: [
            {
              region: 'full',
              mimeType: 'image/webp',
              base64Data: Buffer.alloc(128, 1).toString('base64'),
            },
          ],
        },
      } as unknown as Request,
      res,
    );

    expect(rpcCalled).toBe(true);
    expect(state.statusCode).toBe(402);
    expect((state.body as {code: string}).code).toBe('SCAN_QUOTA_EXCEEDED');
  });
});

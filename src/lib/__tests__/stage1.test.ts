import type {SupabaseClient} from '@supabase/supabase-js';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  calculatePlatformFees,
  computeNextLocationSlot,
  formatCurrency,
} from '@/src/lib/formatters';
import {
  allocateLocationSlot,
  ensureOrganizationDefaults,
  loadMoreInventoryItems,
  loadTenantWorkspace,
  persistWorkspaceDiff,
  processMarketplaceOrder,
  resetDemoStore,
} from '@/src/lib/workspaceDb';
import {
  DEFAULT_CARD_CATEGORIES,
  PAID_SAAS_PLANS,
  SIDEBAR_SECTIONS,
  type StorageLocation,
} from '@/src/types/domain';

describe('DeckLedger Stage 1 Domain & Formatting', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetDemoStore();
  });

  it('formats all currency amounts to two decimal places', () => {
    expect(formatCurrency(0)).toBe('$0.00');
    expect(formatCurrency(29)).toBe('$29.00');
    expect(formatCurrency(839.99)).toBe('$839.99');
    expect(formatCurrency(1234.5)).toBe('$1,234.50');
  });

  it('calculates default platform fees for eBay (13.25% + $0.40) and Shopify/Wix/Square (2.90% + $0.30)', () => {
    const ebay = calculatePlatformFees('ebay', 100);
    expect(ebay.estimatedFees).toBe(13.65);
    expect(ebay.estimatedEarnings).toBe(86.35);

    for (const platform of ['shopify', 'wix', 'square'] as const) {
      const result = calculatePlatformFees(platform, 100);
      expect(result.estimatedFees).toBe(3.2);
      expect(result.estimatedEarnings).toBe(96.8);
    }
  });

  it('allocates sequential slots A-049 -> A-050 and rolls over A-050 -> B-001 at capacity', () => {
    const now = new Date().toISOString();
    const locations: StorageLocation[] = [
      {
        id: 'loc-a',
        org_id: 'org-1',
        name: 'Box A',
        prefix: 'A',
        zone: 'Main',
        max_capacity: 50,
        last_sequence_num: 49,
        next_prefix: 'B',
        is_active: true,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'loc-b',
        org_id: 'org-1',
        name: 'Box B',
        prefix: 'B',
        zone: 'Main',
        max_capacity: 50,
        last_sequence_num: 0,
        next_prefix: 'C',
        is_active: true,
        created_at: now,
        updated_at: now,
      },
    ];

    const step1 = computeNextLocationSlot(locations, 'loc-a');
    expect(step1.slotCode).toBe('A-050');
    expect(step1.targetLocationId).toBe('loc-a');

    const step2 = computeNextLocationSlot(step1.updatedLocations, 'loc-a');
    expect(step2.slotCode).toBe('B-001');
    expect(step2.targetLocationId).toBe('loc-b');
  });

  it('enforces paid-only SaaS tiers, full card categories, and 4 lifecycle sidebar groups without single-item headers', () => {
    expect(PAID_SAAS_PLANS.map((p) => [p.tier, p.monthlyPrice])).toEqual([
      ['starter', 19],
      ['pro', 49],
      ['business', 99],
      ['scale', 249],
    ]);
    expect(DEFAULT_CARD_CATEGORIES.length).toBe(16);
    expect(SIDEBAR_SECTIONS).toHaveLength(4);
    expect(SIDEBAR_SECTIONS.every((s) => s.items.length >= 2)).toBe(true);
    const allSidebarItems = SIDEBAR_SECTIONS.flatMap((s) => s.items);
    expect(allSidebarItems).toHaveLength(13);
    expect(allSidebarItems.some((item) => item.id === 'scan_sift')).toBe(true);
    expect(allSidebarItems.some((item) => item.id === 'buylist')).toBe(true);
    expect(allSidebarItems.some((item) => item.id === 'csv_center')).toBe(true);
  });
});

describe('DeckLedger Stage 1 workspaceDb Persistence', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
    window.localStorage.clear();
    resetDemoStore();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('loads demo workspace, ensures locked Manual Review bin, and persists idempotent diffs', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    await ensureOrganizationDefaults(orgId);
    const ws = await loadTenantWorkspace(orgId);

    const manualBin = ws.siftBins.find((b) => b.name === 'Manual Review');
    expect(manualBin?.is_system_locked).toBe(true);

    // Attempt to delete locked bin should be ignored safely
    await persistWorkspaceDiff(orgId, {
      siftBins: {deleteIds: [manualBin!.id]},
    });
    const afterBinDeleteAttempt = await loadTenantWorkspace(orgId);
    expect(afterBinDeleteAttempt.siftBins.some((b) => b.name === 'Manual Review')).toBe(true);

    // Rollover slot allocation from full Cabinet A -> B-007
    const alloc = await allocateLocationSlot(orgId, 'loc-a');
    expect(alloc.slotCode).toBe('B-007');
  });

  it('processes marketplace orders atomically and blocks overselling', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const before = await loadTenantWorkspace(orgId);
    const item = before.inventoryItems.find((i) => i.id === 'inv-1')!;
    expect(item.quantity).toBe(2);

    await processMarketplaceOrder({
      orgId,
      platform: 'ebay',
      externalOrderId: 'TEST-ORDER-1',
      buyerName: 'Test Buyer',
      subtotal: item.list_price,
      shippingAmount: 0,
      feeAmount: 111.7,
      totalAmount: item.list_price,
      items: [{inventoryItemId: item.id, quantity: 1, unitPrice: item.list_price}],
    });

    const after = await loadTenantWorkspace(orgId);
    expect(after.inventoryItems.find((i) => i.id === item.id)?.quantity).toBe(1);
    expect(
      after.marketplaceListings.every(
        (l) => l.inventory_item_id !== item.id || l.listed_quantity <= 1,
      ),
    ).toBe(true);

    // Attempting to buy 2 when only 1 remains must throw
    await expect(
      processMarketplaceOrder({
        orgId,
        platform: 'shopify',
        externalOrderId: 'TEST-ORDER-OVERSELL',
        buyerName: 'Oversell Buyer',
        subtotal: item.list_price * 2,
        shippingAmount: 0,
        feeAmount: 48,
        totalAmount: item.list_price * 2,
        items: [{inventoryItemId: item.id, quantity: 2, unitPrice: item.list_price}],
      }),
    ).rejects.toThrow(/Insufficient stock/);
  });

  it('queries marketplace_connections_safe instead of raw marketplace_connections when Supabase client is active', async () => {
    const queriedTables: string[] = [];
    const chain = {
      select: () => chain,
      eq: () => chain,
      is: () => chain,
      order: () => chain,
      limit: () => Promise.resolve({data: [], error: null}),
      single: () =>
        Promise.resolve({
          data: {
            id: 'org-live',
            name: 'Live Shop',
            slug: 'live-shop',
            plan_tier: 'pro',
            billing_status: 'active',
            currency: 'USD',
            created_by: 'user-1',
            created_at: '',
            updated_at: '',
          },
          error: null,
        }),
      then: (resolve: (val: {data: unknown[]; error: null}) => void) =>
        Promise.resolve({data: [], error: null}).then(resolve),
    };

    const mockClient = {
      from: (table: string) => {
        queriedTables.push(table);
        return chain;
      },
    } as unknown as SupabaseClient;

    await loadTenantWorkspace('org-live', mockClient);
    expect(queriedTables).toContain('marketplace_connections_safe');
    expect(queriedTables).not.toContain('marketplace_connections');
  });

  it('returns inventoryTotalCount from loadTenantWorkspace and keyset-paginates loadMoreInventoryItems without duplicates', async () => {
    const orFiltersSeen: string[] = [];
    const makeRow = (id: string, createdAt: string) => ({
      id,
      org_id: 'org-paged',
      sku: `SKU-${id}`,
      category: 'Pokémon',
      title: `Card ${id}`,
      set_name: 'Base',
      card_number: '1',
      condition: 'NM',
      finish: 'Regular',
      grading_company: null,
      grade_value: null,
      quantity: 1,
      is_bulk: false,
      cost_basis: 1,
      market_price: 2,
      list_price: 2,
      location_id: null,
      location_slot: null,
      image_url: null,
      status: 'in_stock',
      notes: '',
      created_at: createdAt,
      updated_at: createdAt,
    });

    const page1 = [makeRow('id-3', '2026-12-29T03:00:00Z'), makeRow('id-2', '2026-12-29T02:00:00Z')];
    const page2 = [makeRow('id-1', '2026-12-29T01:00:00Z')];

    let currentTable = '';
    const chain = {
      select: () => chain,
      eq: () => chain,
      is: () => chain,
      or: (expr: string) => {
        orFiltersSeen.push(expr);
        return chain;
      },
      order: () => chain,
      limit: () => {
        if (currentTable === 'inventory_items' && orFiltersSeen.length > 0) {
          return Promise.resolve({data: page2, error: null});
        }
        if (currentTable === 'inventory_items') {
          return Promise.resolve({data: page1, count: 1248, error: null});
        }
        return Promise.resolve({data: [], error: null});
      },
      single: () =>
        Promise.resolve({
          data: {
            id: 'org-paged',
            name: 'Paged Shop',
            slug: 'paged-shop',
            plan_tier: 'pro',
            billing_status: 'active',
            currency: 'USD',
            created_by: 'user-1',
            created_at: '',
            updated_at: '',
          },
          error: null,
        }),
      then: (resolve: (val: {data: unknown[]; error: null}) => void) =>
        Promise.resolve({data: [], error: null}).then(resolve),
    };

    const mockClient = {
      from: (table: string) => {
        currentTable = table;
        return chain;
      },
    } as unknown as SupabaseClient;

    const ws = await loadTenantWorkspace('org-paged', mockClient);
    expect(ws.inventoryTotalCount).toBe(1248);
    expect(ws.inventoryItems.map((i) => i.id)).toEqual(['id-3', 'id-2']);

    const more = await loadMoreInventoryItems({
      orgId: 'org-paged',
      cursorCreatedAt: '2026-12-29T02:00:00Z',
      cursorId: 'id-2',
      limit: 2,
      client: mockClient,
    });
    expect(orFiltersSeen[0]).toBe(
      'created_at.lt.2026-12-29T02:00:00Z,and(created_at.eq.2026-12-29T02:00:00Z,id.lt.id-2)',
    );
    expect(more.map((i) => i.id)).toEqual(['id-1']);
  });
});

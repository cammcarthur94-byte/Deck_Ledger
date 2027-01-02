// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {DashboardView} from '@/src/components/views/DashboardView';
import {computeDashboardKpis, computeTodayActionQueue} from '@/src/lib/dashboard/metrics';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {findUnpricedItems} from '@/src/lib/inventory/cleanup';
import {computeDefaultIntakeListPrice} from '@/src/lib/pricing/calculateListingPrice';
import type {TenantWorkspace} from '@/src/types/domain';

describe('DashboardView declutter & widget polish', () => {
  it('removes Card Pipeline, Get Live Checklist, and duplicate Connect Store when inventory & channels exist', async () => {
    const demo = createDemoWorkspace();
    const now = new Date().toISOString();
    const workspace: TenantWorkspace = {
      ...demo,
      orders: [],
      syncQueue: [],
      marketplaceListings: [],
      inventoryItems: [
        {
          ...demo.inventoryItems[0],
          id: 'inv-ready',
          category: 'Pokémon',
          list_price: 12.5,
          quantity: 1,
          status: 'in_stock',
          location_id: demo.storageLocations[0].id,
          created_at: now,
          updated_at: now,
        },
        {
          ...demo.inventoryItems[0],
          id: 'inv-unpriced',
          title: 'Unpriced Promo',
          category: 'Pokémon',
          list_price: 0,
          quantity: 1,
          status: 'in_stock',
          location_id: demo.storageLocations[0].id,
          created_at: now,
          updated_at: now,
        },
      ],
      storageLocations: [
        {
          ...demo.storageLocations[0],
          last_sequence_num: 9,
          max_capacity: 100,
        },
      ],
      marketplaceConnections: [
        {
          ...demo.marketplaceConnections[0],
          id: 'conn-draft',
          platform: 'ebay',
          status: 'connected',
          mode: 'simulated',
        },
      ],
    };

    const onNavigate = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <DashboardView
          workspace={workspace}
          onNavigate={onNavigate}
          onOpenAddInventory={vi.fn()}
        />,
      );
    });

    // 1. Redundant sections removed
    expect(container.textContent).not.toContain('Card Pipeline');
    expect(container.textContent).not.toContain('Get Live Checklist');
    expect(container.querySelector('nav[aria-label="Quick actions"]')?.textContent).not.toContain(
      'Connect Store',
    );

    // 2. Channel Health strip is removed from the Dashboard layout
    expect(container.textContent).not.toContain('Channel Health');
    expect(container.textContent).not.toContain('Manage Channels');
    expect(
      Array.from(container.querySelectorAll('button')).some((b) =>
        b.getAttribute('title')?.includes('Configured only'),
      ),
    ).toBe(false);

    // 3. Storage Space and Recent Activity cards are removed from Dashboard
    expect(container.textContent).not.toContain('Storage Space');
    expect(container.textContent).not.toContain('Recent Activity');

    // 4. Single-game Stock Snapshot is hidden on Dashboard
    expect(container.textContent).not.toContain('Stock by Game');

    // 5. Recent Inventory shows Set / # and Condition columns + Unpriced pill for 0-price card
    expect(container.textContent).toContain('Set / #');
    expect(container.textContent).toContain('Condition');
    const unpricedPill = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Unpriced',
    );
    expect(unpricedPill).toBeTruthy();
    await act(async () => {
      unpricedPill?.click();
    });
    expect(onNavigate).toHaveBeenCalledWith('inventory', {inventoryStatus: 'unpriced'});

    // 6. Trend chart defaults to Inventory Intake Trend (Cards Added) when revenue is 0,
    // and switches title to Sales & Profit Trend when Revenue tab is clicked
    expect(container.textContent).toContain('Inventory Intake Trend');
    const revenueTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
      (b) => b.textContent === 'Revenue',
    ) as HTMLButtonElement | undefined;
    expect(revenueTab).toBeTruthy();
    await act(async () => {
      revenueTab?.click();
    });

    expect(container.textContent).toContain('Sales & Profit Trend');
    expect(container.textContent).toContain('Publish 1 Ready Card');
    expect(container.textContent).toContain('View Cards Added');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('renders compact Stock by Game summary strip below chart when 2+ games have stock', async () => {
    const demo = createDemoWorkspace();
    const now = new Date().toISOString();
    const workspace: TenantWorkspace = {
      ...demo,
      inventoryItems: [
        {
          ...demo.inventoryItems[0],
          id: 'inv-pkm',
          category: 'Pokémon',
          list_price: 10,
          quantity: 1,
          status: 'in_stock',
          created_at: now,
          updated_at: now,
        },
        {
          ...demo.inventoryItems[0],
          id: 'inv-mtg',
          category: 'Magic: The Gathering',
          list_price: 20,
          quantity: 1,
          status: 'in_stock',
          created_at: now,
          updated_at: now,
        },
      ],
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <DashboardView
          workspace={workspace}
          onNavigate={vi.fn()}
          onOpenAddInventory={vi.fn()}
        />,
      );
    });

    expect(container.textContent).toContain('Stock by Game');
    expect(container.textContent).toContain('Pokémon');
    expect(container.textContent).toContain('Magic');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('auto-prices intake via default Price Rule, ignores bulk/excluded in unpriced, and renders Auto-Price All', async () => {
    const demo = createDemoWorkspace();
    const now = new Date().toISOString();

    const pricedFromRule = computeDefaultIntakeListPrice({
      item: {
        ...demo.inventoryItems[0],
        market_price: 10,
        market_price_usd: 10,
        list_price: 0,
        manual_price_override: false,
      },
      rules: [
        {
          id: 'rule-default',
          org_id: demo.organization.id,
          name: 'Default +10%',
          platform: 'ebay',
          platforms: ['ebay'],
          strategy: 'pct_above',
          adjustment_value: 10,
          rounding_mode: 'exact',
          floor_price: 1,
          is_active: true,
          created_at: now,
          updated_at: now,
        } as TenantWorkspace['repricingRules'][number],
      ],
      feeConfigs: demo.platformFeeConfigs,
    });
    expect(pricedFromRule).toBe(11);

    const noMarketPrice = computeDefaultIntakeListPrice({
      item: {
        ...demo.inventoryItems[0],
        market_price: null,
        market_price_usd: null,
        list_price: 0,
      },
      rules: demo.repricingRules,
      feeConfigs: demo.platformFeeConfigs,
    });
    expect(noMarketPrice).toBe(0);

    const unpricedSingle = {
      ...demo.inventoryItems[0],
      id: 'inv-single-unpriced',
      list_price: 0,
      is_bulk: false,
      exclude_from_listing: false,
    };
    const bulkUnpriced = {
      ...demo.inventoryItems[0],
      id: 'inv-bulk-unpriced',
      list_price: 0,
      is_bulk: true,
    };
    const excludedUnpriced = {
      ...demo.inventoryItems[0],
      id: 'inv-excluded-unpriced',
      list_price: 0,
      exclude_from_listing: true,
    };

    const filteredUnpriced = findUnpricedItems([
      unpricedSingle,
      bulkUnpriced,
      excludedUnpriced,
    ]);
    expect(filteredUnpriced.map((i) => i.id)).toEqual(['inv-single-unpriced']);

    const workspace: TenantWorkspace = {
      ...demo,
      scanItems: [],
      orders: [],
      syncQueue: [],
      repricingProposals: [],
      inventoryItems: [unpricedSingle, bulkUnpriced, excludedUnpriced],
    };

    const kpis = computeDashboardKpis(workspace);
    expect(kpis.missingPriceCount).toBe(1);
    expect(kpis.alertsTotal).toBe(0);

    const queue = computeTodayActionQueue(workspace, (a) => `$${a.toFixed(2)}`);
    const missingItem = queue.find((q) => q.id === 'missing-price');
    expect(missingItem?.targetView).toBe('inventory');
    expect(missingItem?.preset).toEqual({inventoryStatus: 'unpriced'});

    const onAutoPriceAll = vi.fn().mockResolvedValue(1);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <DashboardView
          workspace={workspace}
          onNavigate={vi.fn()}
          onOpenAddInventory={vi.fn()}
          onAutoPriceAll={onAutoPriceAll}
        />,
      );
    });

    const autoPriceBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Auto-Price All'),
    );
    expect(autoPriceBtn).toBeTruthy();

    await act(async () => {
      autoPriceBtn?.click();
    });
    expect(onAutoPriceAll).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});

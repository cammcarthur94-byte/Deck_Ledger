// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {AnalyticsView} from '@/src/components/views/AnalyticsView';
import {createDemoWorkspace} from '@/src/lib/demoData';
import type {TenantWorkspace} from '@/src/types/domain';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

function buildZeroSalesWorkspace(): TenantWorkspace {
  const demo = createDemoWorkspace();
  const now = new Date().toISOString();
  return {
    ...demo,
    orders: [],
    marketplaceListings: [],
    inventoryItems: [
      {
        ...demo.inventoryItems[0],
        id: 'inv-ready-1',
        title: 'Charizard ex',
        category: 'Pokémon TCG',
        list_price: 24.5,
        quantity: 2,
        status: 'in_stock',
        exclude_from_listing: false,
        created_at: now,
        updated_at: now,
      },
      {
        ...demo.inventoryItems[0],
        id: 'inv-unpriced-1',
        title: 'Pikachu Promo',
        category: 'Pokémon TCG',
        list_price: 0,
        quantity: 1,
        status: 'in_stock',
        exclude_from_listing: false,
        created_at: now,
        updated_at: now,
      },
    ],
  };
}

describe('AnalyticsView Overview declutter & zero-sales polish', () => {
  it('condenses timeframe pills, removes duplicate Connect Store CTAs, disables Export CSV on 0 sales, and fixes KPI badges', async () => {
    const workspace = buildZeroSalesWorkspace();
    const onNavigate = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <ToastProvider>
          <AnalyticsView workspace={workspace} onNavigate={onNavigate} />
        </ToastProvider>,
      );
    });

    const text = container.textContent ?? '';

    // 1. Condensed 5 timeframe pills
    const timeframeTablist = container.querySelector('[aria-label="Analytics timeframe"]');
    const timeframeTabs = Array.from(timeframeTablist?.querySelectorAll('[role="tab"]') ?? []).map(
      (el) => el.textContent?.trim(),
    );
    expect(timeframeTabs).toEqual(['7D', '30D', '90D', 'YTD', 'All']);

    // 2. Single compact zero-sales banner + no duplicate Connect Store CTAs
    expect(text).toContain('No sales recorded in this period (30D)');
    expect(text).toContain('View All Time');
    expect(text).not.toContain('View Inventory');
    expect(text).toContain('Publish Ready Listings (1)');
    expect(text).not.toContain('Connect Store');

    // Top 5 Cards defaults to Market Value with a List Price toggle and no repeated sub-label
    expect(text).toContain('Top 5 Cards');
    expect(text).toContain('Market Value');
    expect(text).toContain('List Price');
    expect(text).not.toContain('stock value');

    // 3. Channel chart type toggle hidden when no sales data
    expect(container.querySelector('[aria-label="Channel chart type"]')).toBeNull();

    // 4. Export CSV disabled when active Overview has 0 sales rows
    const exportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Export CSV'),
    );
    expect(exportBtn?.disabled).toBe(true);

    // 5. KPI labels & badges
    expect(text).toContain('after fees, shipping & card cost');
    expect(text).toContain('Priced only');
    expect(text).toContain('Intake scans');
    expect(text).not.toContain('Current stock');

    // 6. Clicking "1 unpriced" navigates to Inventory -> Needs Price
    const unpricedBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '1 unpriced',
    );
    expect(unpricedBtn).toBeTruthy();
    await act(async () => {
      unpricedBtn?.click();
    });
    expect(onNavigate).toHaveBeenCalledWith('inventory', {inventoryStatus: 'unpriced'});

    // 7. Switching to Inventory and Scanning tabs works cleanly and enables Export CSV when rows exist
    const inventoryTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
      (b) => b.textContent?.trim() === 'Inventory',
    ) as HTMLElement | undefined;
    await act(async () => {
      inventoryTab?.click();
    });
    expect(container.textContent).toContain('Inventory Value by Card Game');
    expect(exportBtn?.disabled).toBe(false);

    const scanningTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
      (b) => b.textContent?.trim() === 'Scanning',
    ) as HTMLElement | undefined;
    await act(async () => {
      scanningTab?.click();
    });
    expect(container.textContent).toContain('Scan');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});

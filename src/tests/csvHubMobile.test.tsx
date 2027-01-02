// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {CsvHubView} from '@/src/components/views/CsvHubView';
import type {TenantWorkspace} from '@/src/types/domain';

function makeWorkspace(): TenantWorkspace {
  const now = '2026-12-28T12:00:00.000Z';
  return {
    organization: {
      id: 'org-1',
      name: 'DeckLedger Shop',
      slug: 'deckledger-shop',
      base_currency: 'CAD',
      created_at: now,
      updated_at: now,
    },
    members: [],
    storageLocations: [],
    inventoryItems: [],
    marketplaceConnections: [],
    marketplaceListings: [],
    listingTemplates: [],
    orders: [],
    orderItems: [],
    buylistSessions: [],
    buylistItems: [],
    scanItems: [],
    syncQueue: [],
    repricingRules: [],
    repricingProposals: [],
    platformFeeConfigs: [],
    payouts: [],
    activityLogs: [],
    activityLog: [
      {
        id: 'log-1',
        org_id: 'org-1',
        actor_label: 'Owner',
        action: 'inventory.csv_imported',
        entity_type: 'inventory_item',
        entity_id: 'batch-1',
        summary: 'Imported stock.csv',
        metadata: {
          dataset: 'inventory',
          filename: 'stock.csv',
          added: 1,
          merged: 0,
          skipped: 0,
          status: 'Completed',
          import_batch_id: 'batch-1',
          rollback: {created_ids: ['inv-1'], previous_snapshots: []},
        },
        created_at: now,
      },
    ],
  } as unknown as TenantWorkspace;
}

describe('CsvHubView mobile activity rows', () => {
  it('shows a tappable Rollback action in the mobile Recent CSV Activity row', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <ToastProvider>
          <CsvHubView
            workspace={makeWorkspace()}
            categories={['Pokémon']}
            mode="demo"
            onRefreshWorkspace={vi.fn(async () => {})}
          />
        </ToastProvider>,
      );
    });

    const rollbackButtons = Array.from(container.querySelectorAll('button')).filter(
      (button) => button.textContent?.trim() === 'Rollback',
    );
    expect(rollbackButtons.length).toBeGreaterThan(0);
    const mobileRollback = rollbackButtons.find((button) =>
      button.className.includes('min-h-[44px]'),
    );
    expect(mobileRollback).toBeTruthy();
    expect(container.textContent).toContain('stock.csv');

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('shows export options in the header and collapses dataset filters by default', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <ToastProvider>
          <CsvHubView
            workspace={makeWorkspace()}
            categories={['Pokémon']}
            mode="demo"
            onRefreshWorkspace={vi.fn(async () => {})}
          />
        </ToastProvider>,
      );
    });

    const text = container.textContent ?? '';
    expect(text).toContain('UTF-8 BOM (Excel compatible)');
    expect(text).toContain('Formula-safe CSV');
    const filterToggles = Array.from(container.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Filter export'),
    );
    expect(filterToggles.length).toBe(4);
    expect(filterToggles.every((b) => b.getAttribute('aria-expanded') === 'false')).toBe(true);
    const hiddenFilterGrids = container.querySelectorAll('.hidden.grid-cols-1');
    expect(hiddenFilterGrids.length).toBe(4);

    act(() => {
      filterToggles[0]?.click();
    });
    expect(filterToggles[0]?.getAttribute('aria-expanded')).toBe('true');

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('disables Download CSV when a dataset has 0 rows', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <ToastProvider>
          <CsvHubView
            workspace={makeWorkspace()}
            categories={['Pokémon']}
            mode="demo"
            onRefreshWorkspace={vi.fn(async () => {})}
          />
        </ToastProvider>,
      );
    });

    const downloadButtons = Array.from(container.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Download CSV'),
    );
    expect(downloadButtons.length).toBe(5);
    for (const button of downloadButtons) {
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('title')).toMatch(/No rows/);
    }

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('hides the Actions column in Recent CSV Activity when no row has actions', () => {
    const workspace = makeWorkspace();
    workspace.activityLog = [
      {
        id: 'log-export',
        org_id: 'org-1',
        actor_label: 'Owner',
        action: 'csv.exported',
        entity_type: 'inventory_item',
        entity_id: 'batch-2',
        summary: 'Exported inventory.csv',
        metadata: {
          dataset: 'Inventory',
          filename: 'inventory.csv',
          rowCount: 12,
          status: 'Completed',
        },
        created_at: '2026-12-28T12:00:00.000Z',
      },
    ] as unknown as TenantWorkspace['activityLog'];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <ToastProvider>
          <CsvHubView
            workspace={workspace}
            categories={['Pokémon']}
            mode="demo"
            onRefreshWorkspace={vi.fn(async () => {})}
          />
        </ToastProvider>,
      );
    });

    const actionHeaders = Array.from(container.querySelectorAll('th')).filter(
      (th) => th.textContent?.trim() === 'Actions',
    );
    expect(actionHeaders.length).toBe(0);
    expect(container.textContent).toContain('inventory.csv');

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});

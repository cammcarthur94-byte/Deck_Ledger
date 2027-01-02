// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {InventoryViews} from '@/src/components/views/InventoryViews';
import {OverviewViews} from '@/src/components/views/OverviewViews';
import {getActionCenterCounts} from '@/src/lib/alerts/actionCenterCounts';
import type {InventoryItem, TenantWorkspace} from '@/src/types/domain';

function makeWorkspace(items: InventoryItem[]): TenantWorkspace {
  const now = '2026-12-28T12:00:00.000Z';
  return {
    organization: {
      id: 'org-1',
      name: 'DeckLedger Shop',
      slug: 'deckledger-shop',
      base_currency: 'CAD',
      created_at: now,
      updated_at: now,
    } as TenantWorkspace['organization'],
    members: [],
    storageLocations: [
      {
        id: 'loc-1',
        org_id: 'org-1',
        name: 'Binder A',
        prefix: 'A',
        zone: 'Main',
        type: 'binder',
        capacity: 100,
        max_capacity: 100,
        last_sequence_num: 2,
        next_prefix: 'A',
        is_active: true,
        notes: '',
        created_at: now,
        updated_at: now,
      },
    ],
    inventoryItems: items,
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
  } as unknown as TenantWorkspace;
}

function makeItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  const now = '2026-12-28T12:00:00.000Z';
  return {
    id: 'inv-1',
    org_id: 'org-1',
    sku: 'PKM-001',
    category: 'Pokémon',
    title: 'Pikachu V',
    set_name: 'Vivid Voltage',
    card_number: '043/185',
    condition: 'NM',
    finish: 'Holo',
    grading_company: null,
    grade_value: null,
    quantity: 2,
    is_bulk: false,
    cost_basis: 0,
    market_price: 2.5,
    list_price: 3.0,
    location_id: 'loc-1',
    location_slot: 'A-001',
    image_url: null,
    status: 'in_stock',
    notes: '',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

describe('Action Center Cleanup UX', () => {
  it('collapses Aging Stock & Slow-Mover Rules (0) into a slim bar with 60+ days copy and expand toggle', async () => {
    const workspace = makeWorkspace([makeItem()]);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <ToastProvider>
          <OverviewViews
            view="action_center"
            actionCenterTab="cleanup"
            workspace={workspace}
            onNavigate={vi.fn()}
            onApproveProposal={vi.fn()}
            onRejectProposal={vi.fn()}
            onConfirmScanItem={vi.fn()}
            onRetrySyncJob={vi.fn()}
            cleanupContent={<div data-testid="cleanup-stub">Cleanup</div>}
          />
        </ToastProvider>,
      );
    });

    expect(container.textContent).toContain('Aging Stock & Slow-Mover Rules (0)');
    expect(container.textContent).toContain('No singles unsold for 60+ days');
    expect(container.textContent).not.toContain('Great turnover!');

    const expandBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Edit Rules'),
    );
    expect(expandBtn).toBeTruthy();

    await act(async () => {
      expandBtn?.click();
    });

    expect(container.textContent).toContain(
      'Great turnover! You have no singles sitting unsold for 60+ days.',
    );

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('renders merged queue tabs without Unpriced section and supports Only show queues with items toggle', async () => {
    const missingCostItem = makeItem({id: 'inv-1', cost_basis: 0});
    const workspace = makeWorkspace([missingCostItem]);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <ToastProvider>
          <InventoryViews
            view="inventory_cleanup"
            workspace={workspace}
            categories={['Pokémon']}
            onNavigate={vi.fn()}
            onOpenAddModal={vi.fn()}
            onUpdateInventoryItem={vi.fn().mockResolvedValue(undefined)}
            onDeleteInventoryItem={vi.fn()}
            onAllocateNextSlot={vi.fn().mockResolvedValue('A-002')}
            onCreateLocation={vi.fn()}
            onUpdateLocation={vi.fn()}
            onDeleteLocation={vi.fn()}
            onMergeDuplicateGroup={vi.fn()}
            onImportCsvRows={vi.fn()}
          />
        </ToastProvider>,
      );
    });

    expect(container.textContent).toContain('Missing Cost');
    expect(container.textContent).toContain('Missing Slot');
    expect(container.textContent).toContain('Duplicates');
    expect(container.textContent).toContain('30-Day Trash');
    expect(container.textContent).not.toContain('Unpriced');
    expect(container.textContent).toContain('Only show queues with items');

    const queueCheckbox = Array.from(container.querySelectorAll('input[type="checkbox"]')).find(
      (el) => el.parentElement?.textContent?.includes('Only show queues with items'),
    ) as HTMLInputElement | undefined;
    expect(queueCheckbox).toBeTruthy();

    await act(async () => {
      queueCheckbox?.click();
    });

    expect(container.textContent).toContain('Missing Cost');
    expect(container.textContent).not.toContain('Missing Slot');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('excludes unpriced items from Action Center badge count so TopBar matches Action Center tabs', () => {
    const unpricedItem = makeItem({id: 'inv-unpriced', list_price: 0, cost_basis: 1.5});
    const workspace = makeWorkspace([unpricedItem]);

    const counts = getActionCenterCounts(workspace, new Set());
    expect(counts.urgentCount).toBe(0);
    expect(counts.cleanupCount).toBe(0);
    expect(counts.pricingCount).toBe(0);
    expect(counts.totalCount).toBe(0);

    // Marketplace connection error is included in both urgentCount and totalCount unless dismissed
    const errorWorkspace: TenantWorkspace = {
      ...workspace,
      marketplaceConnections: [
        {
          id: 'conn-1',
          org_id: 'org-1',
          platform: 'ebay',
          status: 'error',
        } as unknown as TenantWorkspace['marketplaceConnections'][number],
      ],
    };
    const errorCounts = getActionCenterCounts(errorWorkspace, new Set());
    expect(errorCounts.urgentCount).toBe(1);
    expect(errorCounts.totalCount).toBe(1);

    const dismissedCounts = getActionCenterCounts(
      errorWorkspace,
      new Set(['expired_conn:conn-1']),
    );
    expect(dismissedCounts.urgentCount).toBe(0);
    expect(dismissedCounts.totalCount).toBe(0);
  });

  it('counts retrying channel sync jobs as urgent and renders actionable Channel Issue rows', async () => {
    const base = makeWorkspace([makeItem()]);
    const workspace: TenantWorkspace = {
      ...base,
      marketplaceConnections: [
        {
          id: 'conn-ebay',
          org_id: 'org-1',
          platform: 'ebay',
          status: 'connected',
          mode: 'live',
          token_expires_at: '2099-01-01T00:00:00.000Z',
        } as unknown as TenantWorkspace['marketplaceConnections'][number],
      ],
      syncQueue: [
        {
          id: 'sync-retry-1',
          org_id: 'org-1',
          connection_id: 'conn-ebay',
          platform: 'ebay',
          status: 'retrying',
          last_error: 'eBay API rate limit (HTTP 429) — retrying in 5m',
        } as unknown as TenantWorkspace['syncQueue'][number],
      ],
    };

    const counts = getActionCenterCounts(workspace, new Set());
    expect(counts.urgentCount).toBe(1);
    const dismissed = getActionCenterCounts(workspace, new Set(['sync_job:sync-retry-1']));
    expect(dismissed.urgentCount).toBe(0);

    const onNavigate = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <ToastProvider>
          <OverviewViews
            view="action_center"
            actionCenterTab="alerts"
            workspace={workspace}
            onNavigate={onNavigate}
            onApproveProposal={vi.fn()}
            onRejectProposal={vi.fn()}
            onConfirmScanItem={vi.fn()}
            onRetrySyncJob={vi.fn()}
          />
        </ToastProvider>,
      );
    });

    expect(container.textContent).toContain('Channel Issues (1)');
    expect(container.textContent).toContain('Sync Alert');
    expect(container.textContent).toContain('eBay has 1 sync alert');
    const reviewButton = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Review Sync'),
    );
    expect(reviewButton).toBeTruthy();
    await act(async () => {
      reviewButton?.click();
    });
    expect(onNavigate).toHaveBeenCalledWith('marketplaces');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});

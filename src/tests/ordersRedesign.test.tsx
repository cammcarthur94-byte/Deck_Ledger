// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import type {RecordOrderSubmitPayload} from '@/src/components/orders/RecordOrderModal';
import {OrdersPickListView} from '@/src/components/views/OrdersPickListView';
import type {TenantWorkspace} from '@/src/types/domain';

function makeTestWorkspace(): TenantWorkspace {
  const now = '2026-12-28T12:00:00.000Z';
  return {
    organization: {
      id: 'org-1',
      name: 'Test Card Shop',
      slug: 'test-card-shop',
      base_currency: 'USD',
      created_at: now,
      updated_at: now,
    } as TenantWorkspace['organization'],
    members: [],
    storageLocations: [],
    inventoryItems: [
      {
        id: 'inv-1',
        org_id: 'org-1',
        sku: 'PKM-001',
        category: 'Pokémon',
        title: 'Charizard ex',
        set_name: 'Obsidian Flames',
        card_number: '125/197',
        condition: 'NM',
        finish: 'Holo',
        grading_company: null,
        grade_value: null,
        quantity: 3,
        is_bulk: false,
        cost_basis: 12,
        market_price: 25,
        list_price: 26.5,
        location_id: null,
        location_slot: 'A-001',
        image_url: null,
        status: 'in_stock',
        notes: '',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'inv-2',
        org_id: 'org-1',
        sku: 'MTG-002',
        category: 'Magic: The Gathering',
        title: 'The One Ring',
        set_name: 'LTR',
        card_number: '246',
        condition: 'NM',
        finish: 'Regular',
        grading_company: null,
        grade_value: null,
        quantity: 2,
        is_bulk: false,
        cost_basis: 40,
        market_price: 80,
        list_price: 85,
        location_id: null,
        location_slot: 'B-012',
        image_url: null,
        status: 'in_stock',
        notes: '',
        created_at: now,
        updated_at: now,
      },
    ],
    marketplaceConnections: [],
    marketplaceListings: [],
    listingTemplates: [],
    orders: [
      {
        id: 'ord-1',
        org_id: 'org-1',
        platform: 'ebay',
        external_order_id: 'EB-9001',
        buyer_name: 'Alex Mercer Collector',
        status: 'paid',
        subtotal: 65,
        shipping_amount: 4.5,
        fee_amount: 8.9,
        total_amount: 69.5,
        value_of_products: 65,
        ordered_at: now,
        created_at: now,
        updated_at: now,
      },
    ],
    orderItems: [
      {
        id: 'oi-1',
        org_id: 'org-1',
        order_id: 'ord-1',
        inventory_item_id: 'inv-1',
        sku: 'PKM-001',
        title: 'Charizard ex',
        quantity: 2,
        unit_price: 32.5,
        created_at: now,
      },
    ],
    platformFeeConfigs: [],
    repricingRules: [],
    repricingProposals: [],
    syncQueue: [],
    activityLog: [],
    buylistSessions: [],
  } as unknown as TenantWorkspace;
}

describe('Orders page redesign', () => {
  it('removes inline Record Order card and tall CSV banner, defaults Filters collapsed, and shows "Showing X of Y orders"', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <ToastProvider>
          <OrdersPickListView
            workspace={makeTestWorkspace()}
            onSimulateOrder={vi.fn(async () => {})}
            onUpdateOrderStatus={vi.fn(async () => {})}
          />
        </ToastProvider>,
      );
    });

    const text = container.textContent ?? '';
    expect(text).not.toContain('Record a Sale or Test Order');
    expect(text).not.toContain('Import TCGplayer Orders');
    expect(text).toContain('Showing 1 of 1 orders');
    expect(text).toContain('Show Filters');
    expect(text).toContain('Record Order');
    expect(text).toContain('Import Shipping CSV');
    expect(text).toContain('Tracking required (>$49.99)');

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('opens Record Order modal, supports multi-item selection, validates stock, and submits payload', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onSimulateOrder = vi.fn(async (_payload: RecordOrderSubmitPayload) => {});

    try {
      act(() => {
        root.render(
          <ToastProvider>
            <OrdersPickListView
              workspace={makeTestWorkspace()}
              onSimulateOrder={onSimulateOrder}
              onUpdateOrderStatus={vi.fn(async () => {})}
            />
          </ToastProvider>,
        );
      });

      // Click "+ Record Order" button
      const recordBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Record Order'),
      );
      expect(recordBtn).toBeTruthy();

      act(() => {
        recordBtn?.click();
      });

      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();

      // Search input should open dropdown on click/focus
      const searchInput = dialog?.querySelector<HTMLInputElement>(
        'input[aria-label="Search cards to add to order"]',
      );
      expect(searchInput).toBeTruthy();

      act(() => {
        searchInput?.click();
      });

      // Add both cards
      const charizardOption = Array.from(dialog?.querySelectorAll('button') ?? []).find((b) =>
        b.textContent?.includes('Charizard ex'),
      );
      expect(charizardOption).toBeTruthy();
      act(() => {
        charizardOption?.click();
      });

      act(() => {
        searchInput?.click();
      });
      const ringOption = Array.from(dialog?.querySelectorAll('button') ?? []).find((b) =>
        b.textContent?.includes('The One Ring'),
      );
      expect(ringOption).toBeTruthy();
      act(() => {
        ringOption?.click();
      });

      // Both items added -> subtotal 26.50 + 85.00 = 111.50 -> Tracking required (>$49.99)
      expect(dialog?.textContent).toContain('2 card(s) selected');
      expect(dialog?.textContent).toContain('Tracking required (>$49.99)');

      // Submit form
      const submitBtn = dialog?.querySelector<HTMLButtonElement>('button[type="submit"]');
      expect(submitBtn?.disabled).toBe(false);

      await act(async () => {
        submitBtn?.click();
      });

      expect(onSimulateOrder).toHaveBeenCalledTimes(1);
      const submitted = onSimulateOrder.mock.calls[0]?.[0];
      expect(submitted.items).toHaveLength(2);
      expect(submitted.items[0]).toMatchObject({
        inventoryItemId: 'inv-1',
        quantity: 1,
        unitPrice: 26.5,
      });
      expect(submitted.items[1]).toMatchObject({
        inventoryItemId: 'inv-2',
        quantity: 1,
        unitPrice: 85,
      });
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('opens Import Shipping CSV modal when clicking Import Shipping CSV', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <ToastProvider>
          <OrdersPickListView
            workspace={makeTestWorkspace()}
            onSimulateOrder={vi.fn(async () => {})}
            onUpdateOrderStatus={vi.fn(async () => {})}
          />
        </ToastProvider>,
      );
    });

    const importBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Import Shipping CSV'),
    );
    expect(importBtn).toBeTruthy();

    act(() => {
      importBtn?.click();
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('Import TCGplayer Shipping CSV');

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('shows a friendly empty state with quick actions and hides unused controls when there are 0 orders', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const base = makeTestWorkspace();
    const emptyWorkspace = {...base, orders: [], orderItems: []} as TenantWorkspace;

    act(() => {
      root.render(
        <ToastProvider>
          <OrdersPickListView
            workspace={emptyWorkspace}
            onSimulateOrder={vi.fn(async () => {})}
            onUpdateOrderStatus={vi.fn(async () => {})}
            onOpenMarketplaces={vi.fn()}
          />
        </ToastProvider>,
      );
    });

    const text = container.textContent ?? '';
    expect(text).toContain('No orders yet');
    expect(text).not.toContain('No matching orders');
    expect(text).toContain('Check Marketplaces');
    expect(text).not.toContain('Comfortable');
    expect(text).not.toContain('Customize');
    const exportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Export Tracking CSV'),
    ) as HTMLButtonElement | undefined;
    expect(exportBtn).toBeTruthy();
    expect(exportBtn?.disabled).toBe(true);

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});

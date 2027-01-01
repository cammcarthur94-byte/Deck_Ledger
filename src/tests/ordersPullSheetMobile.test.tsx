// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {OrdersPickListView} from '@/src/components/views/OrdersPickListView';
import type {TenantWorkspace} from '@/src/types/domain';

function makeWorkspace(): TenantWorkspace {
  const now = '2026-12-28T12:00:00.000Z';
  return {
    organization: {
      id: 'org-1',
      name: 'Test Card Shop',
      slug: 'test-card-shop',
      base_currency: 'USD',
      created_at: now,
      updated_at: now,
    },
    members: [],
    storageLocations: [
      {
        id: 'loc-1',
        org_id: 'org-1',
        name: 'Binder A',
        prefix: 'A',
        zone: 'pick_face',
        pick_sequence: 1,
        next_prefix: null,
        created_at: now,
        updated_at: now,
      },
    ],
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
        quantity: 3,
        is_bulk: false,
        cost_basis: 12,
        market_price: 25,
        list_price: 26.5,
        location_id: 'loc-1',
        location_slot: 'A-001',
        slot_position: 1,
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

describe('Orders Pull Sheet mobile polish', () => {
  it('renders compact mobile pick rows and only one desktop condition indicator', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <ToastProvider>
          <OrdersPickListView
            workspace={makeWorkspace()}
            onSimulateOrder={vi.fn(async () => {})}
            onUpdateOrderStatus={vi.fn(async () => {})}
          />
        </ToastProvider>,
      );
    });

    const pullTab = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Pull Sheet (1)'),
    );
    expect(pullTab).toBeTruthy();
    act(() => {
      pullTab!.click();
    });

    const headers = Array.from(container.querySelectorAll('th')).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).not.toContain('Condition');
    expect(headers).toContain('Card');

    const markPicked = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Mark Picked'),
    );
    expect(markPicked).toBeTruthy();
    expect(container.querySelector('input[aria-label="Mark Charizard ex pulled"]')).toBeTruthy();

    act(() => {
      markPicked!.click();
    });
    expect(container.textContent).toContain('Picked ✓');

    act(() => {
      root.unmount();
    });
    container.remove();
  });
});

// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {LocationsView} from '@/src/components/views/LocationsView';
import type {TenantWorkspace} from '@/src/types/domain';

function makeLocationsWorkspace(): TenantWorkspace {
  const now = '2026-12-28T12:00:00.000Z';
  return {
    organization: {
      id: 'org-1',
      name: 'Test Shop',
      slug: 'test-shop',
      base_currency: 'USD',
      created_at: now,
      updated_at: now,
    } as TenantWorkspace['organization'],
    members: [],
    storageLocations: [
      {
        id: 'loc-1',
        org_id: 'org-1',
        name: 'Singles Cabinet A',
        prefix: 'A',
        zone: 'Floor Vault',
        pick_sequence: 1000,
        max_capacity: 500,
        last_sequence_num: 51,
        next_prefix: 'B',
        is_active: true,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'loc-2',
        org_id: 'org-1',
        name: 'Binder Vault B',
        prefix: 'B',
        zone: 'overstock',
        pick_sequence: 1010,
        max_capacity: 500,
        last_sequence_num: 6,
        next_prefix: 'C',
        is_active: true,
        created_at: now,
        updated_at: now,
      },
    ],
    inventoryItems: [
      {
        id: 'inv-a1',
        org_id: 'org-1',
        sku: 'PKM-PRE-161',
        category: 'Pokémon',
        title: 'Umbreon ex SIR',
        set_name: 'Prismatic Evolutions',
        card_number: '161/131',
        condition: 'NM',
        finish: 'Holo',
        rarity: 'Special Illustration Rare',
        grading_company: null,
        grade_value: null,
        quantity: 2,
        is_bulk: false,
        cost_basis: 480,
        market_price: 825,
        list_price: 850,
        location_id: 'loc-1',
        location_slot: 'A-049',
        image_url: null,
        status: 'listed',
        notes: '',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'inv-b1',
        org_id: 'org-1',
        sku: 'PKM-OBF-125',
        category: 'Pokémon',
        title: 'Charizard ex',
        set_name: 'Obsidian Flames',
        card_number: '125/197',
        condition: 'NM',
        finish: 'Holo',
        rarity: 'Double Rare',
        grading_company: null,
        grade_value: null,
        quantity: 1,
        is_bulk: false,
        cost_basis: 12,
        market_price: 19.5,
        list_price: 21,
        location_id: 'loc-2',
        location_slot: 'B-006',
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
    orders: [],
    orderItems: [],
    platformFeeConfigs: [],
    repricingRules: [],
    repricingProposals: [],
    syncQueue: [],
    activityLog: [],
    buylistSessions: [],
  } as unknown as TenantWorkspace;
}

describe('Locations slide-over drawer polish', () => {
  it('renders Edit Location drawer in a full-viewport portal with emerald active Type button and closes on backdrop/Escape', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          <ToastProvider>
            <LocationsView
              workspace={makeLocationsWorkspace()}
              onAllocateNextSlot={vi.fn(async () => 'A-052')}
              onCreateLocation={vi.fn(async () => {})}
              onUpdateLocation={vi.fn(async () => {})}
              onDeleteLocation={vi.fn(async () => {})}
            />
          </ToastProvider>,
        );
      });

      // Open the row overflow menu, then open the Edit drawer for Singles Cabinet A
      const moreBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="More actions for Singles Cabinet A"]',
      );
      expect(moreBtn).toBeTruthy();
      act(() => {
        moreBtn?.click();
      });
      const editBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Edit Limit'),
      );
      expect(editBtn).toBeTruthy();

      act(() => {
        editBtn?.click();
      });

      // Rendered in document.body via portal, NOT inside container
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
      expect(dialog).toBeTruthy();
      expect(dialog?.className).toContain('fixed inset-0 z-50');
      expect(dialog?.className).toContain('bg-slate-900/25');
      expect(dialog?.textContent).toContain('Edit Singles Cabinet A');

      // Active Type button uses emerald green instead of blue
      const cabinetBtn = Array.from(dialog?.querySelectorAll('button') ?? []).find(
        (b) => b.textContent?.trim() === 'Cabinet',
      );
      expect(cabinetBtn).toBeTruthy();
      expect(cabinetBtn?.className).toContain('border-emerald-600');
      expect(cabinetBtn?.className).toContain('bg-emerald-50');
      expect(cabinetBtn?.className).not.toContain('border-blue-600');

      // Pressing Escape closes the drawer
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();

      // Re-open via the overflow menu and verify backdrop click closes cleanly
      act(() => {
        moreBtn?.click();
      });
      const editBtnAgain = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Edit Limit'),
      );
      act(() => {
        editBtnAgain?.click();
      });
      const reopened = document.body.querySelector<HTMLElement>('[role="dialog"]');
      expect(reopened).toBeTruthy();
      act(() => {
        reopened?.click();
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('opens a large location inventory modal filtered strictly to the selected location when clicking View Cards', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          <ToastProvider>
            <LocationsView
              workspace={makeLocationsWorkspace()}
              onAllocateNextSlot={vi.fn(async () => 'A-052')}
              onCreateLocation={vi.fn(async () => {})}
              onUpdateLocation={vi.fn(async () => {})}
              onDeleteLocation={vi.fn(async () => {})}
            />
          </ToastProvider>,
        );
      });

      const viewCardsButtons = Array.from(container.querySelectorAll('button')).filter((b) =>
        b.textContent?.includes('View Cards'),
      );
      expect(viewCardsButtons.length).toBeGreaterThanOrEqual(2);

      // Click View Cards on Singles Cabinet A (loc-1)
      act(() => {
        viewCardsButtons[0].click();
      });

      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
      expect(dialog).toBeTruthy();
      expect(dialog?.textContent).toContain('Singles Cabinet A');
      expect(dialog?.textContent).toContain('Location Inventory');
      expect(dialog?.textContent).toContain('Umbreon ex SIR');
      expect(dialog?.textContent).not.toContain('Charizard ex');

      // Pressing Escape closes the modal
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });
});

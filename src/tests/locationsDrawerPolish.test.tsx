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
        max_capacity: 500,
        last_sequence_num: 51,
        next_prefix: 'B',
        is_active: true,
        created_at: now,
        updated_at: now,
      },
    ],
    inventoryItems: [],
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

      // Open Edit drawer for Singles Cabinet A
      const editBtn = Array.from(container.querySelectorAll('button')).find((b) =>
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

      // Re-open and verify backdrop click closes cleanly
      act(() => {
        editBtn?.click();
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
});

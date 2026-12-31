// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {formatStreamTitle, LocationsView} from '@/src/components/views/LocationsView';
import type {TenantWorkspace} from '@/src/types/domain';

function makeUpgradesWorkspace(): TenantWorkspace {
  const now = '2026-12-30T12:00:00.000Z';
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
    chaosStreams: [
      {
        id: 'stream-pkmn',
        org_id: 'org-1',
        name: 'pokemon singles',
        prefix: 'PKMN',
        current_box_number: 1,
        current_box_label: '1',
        current_bin_number: 1,
        bin_padding: 4,
        max_cards_per_bin: 50,
        max_bins_per_box: 100,
        auto_rollover_box: true,
        priority: 1,
        is_active: true,
        routing_rules: {games: ['Pokémon']},
        created_at: now,
        updated_at: now,
      },
    ],
    storageLocations: [
      {
        id: 'bin-1',
        org_id: 'org-1',
        name: 'pokemon singles · PKMN-1-0001',
        prefix: 'PKMN-1-0001',
        zone: 'pick_face',
        stream_id: 'stream-pkmn',
        box_number: 1,
        box_label: '1',
        bin_number: 1,
        is_closed: true,
        pick_sequence: 10,
        max_capacity: 50,
        last_sequence_num: 50,
        current_slot_count: 50,
        next_prefix: null,
        is_active: true,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'bin-2',
        org_id: 'org-1',
        name: 'pokemon singles · PKMN-1-0002',
        prefix: 'PKMN-1-0002',
        zone: 'pick_face',
        stream_id: 'stream-pkmn',
        box_number: 1,
        box_label: '1',
        bin_number: 2,
        is_closed: false,
        pick_sequence: 20,
        max_capacity: 50,
        last_sequence_num: 12,
        current_slot_count: 12,
        next_prefix: null,
        is_active: true,
        created_at: now,
        updated_at: now,
      },
    ],
    inventoryItems: [
      {
        id: 'inv-1',
        org_id: 'org-1',
        sku: 'PKM-1',
        category: 'Pokémon',
        title: 'Pikachu ex',
        set_name: 'Surging Sparks',
        card_number: '057/191',
        condition: 'NM',
        finish: 'Holo',
        rarity: 'Double Rare',
        grading_company: null,
        grade_value: null,
        quantity: 1,
        is_bulk: false,
        cost_basis: 5,
        market_price: 10,
        list_price: 11,
        location_id: 'bin-2',
        location_slot: 'PKMN-1-0002',
        image_url: null,
        status: 'in_stock',
        notes: '',
        created_at: now,
        updated_at: now,
      },
      {
        id: 'inv-unassigned',
        org_id: 'org-1',
        sku: 'PKM-UNASSIGNED',
        category: 'Pokémon',
        title: 'Charizard VSTAR',
        set_name: 'Crown Zenith',
        card_number: '019/159',
        condition: 'NM',
        finish: 'Holo',
        rarity: 'Ultra Rare',
        grading_company: null,
        grade_value: null,
        quantity: 2,
        is_bulk: false,
        cost_basis: 4,
        market_price: 9,
        list_price: 10,
        location_id: null,
        location_slot: null,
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

describe('LocationsView practical upgrades', () => {
  it('formats stream titles cleanly while preserving acronyms', () => {
    expect(formatStreamTitle('pokemon singles')).toBe('Pokemon Singles');
    expect(formatStreamTitle('MTG bulk')).toBe('MTG Bulk');
  });

  it('surfaces unassigned cards KPI with 1-click Auto-Assign and formats stream title', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onAutoAssign = vi.fn(async () => ({assignedCount: 1, skippedCount: 0}));

    try {
      act(() => {
        root.render(
          <ToastProvider>
            <LocationsView
              workspace={makeUpgradesWorkspace()}
              onAllocateNextSlot={vi.fn(async () => 'PKMN-1-0002')}
              onCreateLocation={vi.fn(async () => {})}
              onUpdateLocation={vi.fn(async () => {})}
              onDeleteLocation={vi.fn(async () => {})}
              onAutoAssignUnassigned={onAutoAssign}
            />
          </ToastProvider>,
        );
      });

      expect(container.textContent).toContain('Pokemon Singles');
      expect(container.textContent).toContain('Unassigned Cards');
      expect(container.textContent).toContain('2 copies');

      const autoAssignBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Auto-Assign by Chaos Rules'),
      );
      expect(autoAssignBtn).toBeTruthy();

      await act(async () => {
        autoAssignBtn?.click();
      });
      expect(onAutoAssign).toHaveBeenCalledTimes(1);
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('tucks Auto-space by 10s and Transfer Manifest into the More menu', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onTransfer = vi.fn();

    try {
      act(() => {
        root.render(
          <ToastProvider>
            <LocationsView
              workspace={makeUpgradesWorkspace()}
              onOpenLocationTransfer={onTransfer}
              onAllocateNextSlot={vi.fn(async () => 'PKMN-1-0002')}
              onCreateLocation={vi.fn(async () => {})}
              onUpdateLocation={vi.fn(async () => {})}
              onDeleteLocation={vi.fn(async () => {})}
            />
          </ToastProvider>,
        );
      });

      // Not directly visible in top toolbar before opening More
      expect(container.textContent).not.toContain('Auto-space by 10s');
      expect(container.textContent).not.toContain('Transfer Manifest');

      const moreBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'More',
      );
      expect(moreBtn).toBeTruthy();

      act(() => {
        moreBtn?.click();
      });

      expect(container.textContent).toContain('Auto-space by 10s');
      expect(container.textContent).toContain('Transfer Manifest');

      const transferBtn = Array.from(container.querySelectorAll('[role="menuitem"]')).find((b) =>
        b.textContent?.includes('Transfer Manifest'),
      ) as HTMLButtonElement | undefined;
      act(() => {
        transferBtn?.click();
      });
      expect(onTransfer).toHaveBeenCalledTimes(1);
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('opens DividerLabelPrintModal for PKMN-1-0001 through PKMN-1-0020 from stream card', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          <ToastProvider>
            <LocationsView
              workspace={makeUpgradesWorkspace()}
              onAllocateNextSlot={vi.fn(async () => 'PKMN-1-0002')}
              onCreateLocation={vi.fn(async () => {})}
              onUpdateLocation={vi.fn(async () => {})}
              onDeleteLocation={vi.fn(async () => {})}
            />
          </ToastProvider>,
        );
      });

      const printBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Print Divider Labels'),
      );
      expect(printBtn).toBeTruthy();

      act(() => {
        printBtn?.click();
      });

      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
      expect(dialog).toBeTruthy();
      expect(dialog?.textContent).toContain('PKMN-1-0001 through PKMN-1-0020');
      expect(dialog?.textContent).toContain('Print 20 Labels');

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

  it('groups bins under collapsible box rows, filters Open/Full/All, and opens slide-over drawer on bin row click', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          <ToastProvider>
            <LocationsView
              workspace={makeUpgradesWorkspace()}
              onAllocateNextSlot={vi.fn(async () => 'PKMN-1-0002')}
              onCreateLocation={vi.fn(async () => {})}
              onUpdateLocation={vi.fn(async () => {})}
              onDeleteLocation={vi.fn(async () => {})}
            />
          </ToastProvider>,
        );
      });

      // Click Group by Box toggle
      const groupToggle = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Group by Box'),
      );
      expect(groupToggle).toBeTruthy();

      act(() => {
        groupToggle?.click();
      });

      expect(container.textContent).toContain('PKMN · Box 1');
      expect(container.textContent).toContain('2/100 bins · 62 cards');

      // Expand PKMN · Box 1
      const boxSummaryRow = Array.from(container.querySelectorAll('[role="button"]')).find((el) =>
        el.textContent?.includes('PKMN · Box 1'),
      ) as HTMLElement | undefined;
      expect(boxSummaryRow).toBeTruthy();

      act(() => {
        boxSummaryRow?.click();
      });

      expect(container.textContent).toContain('PKMN-1-0001');
      expect(container.textContent).toContain('PKMN-1-0002');

      // Click bin-2 row to open slide-over drawer
      const bin2Row = Array.from(container.querySelectorAll('[role="button"]')).find(
        (el) => el.textContent?.includes('PKMN-1-0002') && !el.textContent?.includes('PKMN · Box 1'),
      ) as HTMLElement | undefined;
      expect(bin2Row).toBeTruthy();

      act(() => {
        bin2Row?.click();
      });

      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
      expect(dialog).toBeTruthy();
      expect(dialog?.textContent).toContain('Location Inventory');
      expect(dialog?.textContent).toContain('Pikachu ex');

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
      });

      // Filter by Full pill
      const fullPill = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Full',
      );
      act(() => {
        fullPill?.click();
      });
      expect(container.textContent).toContain('1/100 bins · 50 cards');
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });
});

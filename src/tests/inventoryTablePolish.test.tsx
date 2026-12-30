// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {
  extractCardMetadata,
  resolveInventoryThumbnailUrl,
} from '@/src/components/ui/CardTableCells';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {InventoryViews} from '@/src/components/views/InventoryViews';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {resolveReadableSetInfo} from '@/src/lib/scanning/printingDisplay';

function mount(ui: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<ToastProvider>{ui}</ToastProvider>);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('Inventory Table Polish & Data Mapping', () => {
  it('1. maps PFL set code to Phantasmal Flames instead of Prismatic Evolutions', () => {
    const info = resolveReadableSetInfo({
      game: 'Pokémon',
      setCode: 'PFL',
      setName: 'Prismatic Evolutions',
      collectorNumber: '013/094',
      year: 2025,
    });
    expect(info.setName).toBe('Phantasmal Flames');
    expect(info.setCode).toBe('PFL');
    expect(info.iconUrl).toContain('008_Phantasmal_Flames.png');
    expect(info.isResolved).toBe(true);
  });

  it('2. populates missing rarities and catalog image fallbacks for Umbreon ex SIR, Ulamog, and Mega Charizard X ex', () => {
    const demo = createDemoWorkspace();
    const umbreon = demo.inventoryItems.find((i) => i.id === 'inv-1')!;
    const ulamog = demo.inventoryItems.find((i) => i.id === 'inv-2')!;
    const megaCharizard = {
      ...umbreon,
      id: 'inv-pfl',
      sku: 'PFL-013094-C82F',
      title: 'Mega Charizard X ex',
      set_name: 'Prismatic Evolutions',
      card_number: '013/094',
      notes: '',
      tcgplayer_id: null,
      image_url: null,
    };

    expect(extractCardMetadata(umbreon).rarity).toBe('Special Illustration Rare');
    expect(extractCardMetadata(ulamog).rarity).toBe('Mythic Rare');
    expect(extractCardMetadata(megaCharizard).rarity).toBe('Double Rare');

    expect(resolveInventoryThumbnailUrl(umbreon)).toBe(
      'https://tcgplayer-cdn.tcgplayer.com/product/590112_in_200x200.jpg',
    );
    expect(resolveInventoryThumbnailUrl(ulamog)).toBe(
      'https://tcgplayer-cdn.tcgplayer.com/product/552881_in_200x200.jpg',
    );
  });

  it('3. renders key selling columns, Name / Set line, compact price warning pill, grouped CSV menu, and conditional BulkEditBar', () => {
    const demo = createDemoWorkspace();
    demo.inventoryItems.push({
      ...demo.inventoryItems[0],
      id: 'inv-pfl',
      sku: 'PFL-013094-C82F',
      title: 'Mega Charizard X ex',
      set_name: 'Prismatic Evolutions',
      card_number: '013/094',
      finish: 'Holo',
      notes: '',
      tcgplayer_id: null,
      image_url: null,
      list_price: 25.0,
      market_price: 25.0,
      location_slot: 'A-051',
    });

    const {container, unmount} = mount(
      <InventoryViews
        view="inventory"
        workspace={demo}
        categories={['Pokémon', 'Magic: The Gathering', 'One Piece', 'Disney Lorcana']}
        onOpenAddModal={vi.fn()}
        onOpenPublicBinder={vi.fn()}
        onUpdateInventoryItem={vi.fn().mockResolvedValue(undefined)}
        onDeleteInventoryItem={vi.fn().mockResolvedValue(undefined)}
        onAllocateNextSlot={vi.fn().mockResolvedValue('A-001')}
        onCreateLocation={vi.fn().mockResolvedValue(undefined)}
        onUpdateLocation={vi.fn().mockResolvedValue(undefined)}
        onDeleteLocation={vi.fn().mockResolvedValue(undefined)}
        onMergeDuplicateGroup={vi.fn().mockResolvedValue(undefined)}
        onImportCsvRows={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const headers = Array.from(container.querySelectorAll('thead th')).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toContain('Image');
    expect(headers).toContain('Name');
    expect(headers).toContain('Set');
    expect(headers).toContain('Card #');
    expect(headers).toContain('Rarity');
    expect(headers).toContain('Finish');
    expect(headers).toContain('Qty');
    expect(headers).toContain('Condition');
    expect(headers).toContain('List Price');
    expect(headers).toContain('Market Price');
    expect(headers).toContain('Location / Slot');
    // Secondary columns hidden by default
    expect(headers).not.toContain('Game');
    expect(headers).not.toContain('Language');
    expect(headers).not.toContain('Days in Stock');

    // Mega Charizard X ex resolves to Phantasmal Flames (PFL)
    expect(container.textContent).toContain('Phantasmal Flames (PFL)');

    // Compact price warning pill + hidden-by-default tooltip
    expect(container.textContent).toContain('+41% vs. Market');
    const tooltipEl = container.querySelector('[role="tooltip"]');
    expect(tooltipEl).toBeTruthy();
    expect(tooltipEl?.className).toContain('invisible');
    expect(tooltipEl?.textContent).toContain('Double-check decimal point or variant.');

    // Bulk Edit bar hidden when no rows selected
    expect(container.textContent).not.toContain('Apply to 0 selected');
    expect(container.textContent).not.toContain('Tip: Check rows or click any cost');

    // Share Trade Binder visible & Import / Export dropdown groups the 3 CSV actions
    expect(container.textContent).toContain('Share Trade Binder');
    expect(container.textContent).toContain('Import / Export');
    expect(container.textContent).not.toContain('Export TCGplayer Pricing CSV');

    const csvDropdownBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Import / Export'),
    )!;
    act(() => {
      csvDropdownBtn.click();
    });
    expect(container.textContent).toContain('Import CSV');
    expect(container.textContent).toContain('Export CSV');
    expect(container.textContent).toContain('Export TCGplayer Pricing CSV');

    // Selecting a row reveals Bulk Edit bar
    const firstRowCheckbox = container.querySelector(
      'tbody input[type="checkbox"]',
    ) as HTMLInputElement;
    expect(firstRowCheckbox).toBeTruthy();
    act(() => {
      firstRowCheckbox.click();
    });
    expect(container.textContent).toContain('1 selected');
    expect(container.textContent).toContain('Bulk Edit');

    unmount();
  });
});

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
import {
  buildDeduplicatedLocationsMap,
  getInventoryGroupKey,
  groupInventoryItems,
} from '@/src/lib/inventory/grouping';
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
      rarity: null,
      notes: '',
      tcgplayer_id: null,
      image_url: null,
    };

    expect(extractCardMetadata(umbreon).rarity).toBe('Special Illustration Rare');
    expect(extractCardMetadata(ulamog).rarity).toBe('Mythic');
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
      rarity: null,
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
        onOpenBundleBuilder={vi.fn()}
        onOpenBulkListing={vi.fn()}
      />,
    );

    const headers = Array.from(container.querySelectorAll('thead th')).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toContain('Image');
    expect(headers).toContain('Card');
    expect(headers).toContain('Set');
    expect(headers).toContain('Card #');
    expect(headers).not.toContain('Rarity');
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

    // Mega Charizard X ex resolves to Phantasmal Flames (PFL) in Set column, #013/094 in Card # column, and Double Rare in Card cell
    expect(container.textContent).toContain('Phantasmal Flames');
    expect(container.textContent).toContain('(PFL)');
    expect(container.textContent).toContain('#013/094');
    expect(container.textContent).toContain('Double Rare');

    // Identical Charizard ex rows merge into 1 row with "2 lots", summed Qty 3, and deduplicated B-#006 (×3)
    const charizardRows = Array.from(container.querySelectorAll('tbody tr')).filter((tr) =>
      tr.textContent?.includes('Charizard ex'),
    );
    expect(charizardRows).toHaveLength(1);
    expect(charizardRows[0].textContent).toContain('2 lots');
    expect(charizardRows[0].textContent).toContain('B · #006 (×3)');

    // Shortened Non-Foil label and styled missing-art placeholder with subtle game label
    expect(container.textContent).toContain('Non-Foil');
    expect(container.textContent).not.toContain('Normal (Non-Foil)');
    expect(container.textContent).toContain('Sports');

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

    // Selecting multiple cards swaps the toolbar for the sticky selection bar
    // and keeps lot/list actions in one place.
    const rowCheckboxes = container.querySelectorAll('tbody input[type="checkbox"]');
    act(() => {
      (rowCheckboxes[1] as HTMLInputElement).click();
    });
    expect(container.textContent).toContain('2 selected');
    expect(container.querySelector('[data-selection-bar="true"]')).toBeTruthy();
    expect(container.querySelector('[data-selection-bar-wrapper="true"]')?.className).toContain(
      'sticky top-0 z-20',
    );
    expect(
      Array.from(container.querySelectorAll('button')).filter(
        (b) => b.textContent?.trim() === 'Create Lot (2)',
      ),
    ).toHaveLength(1);
    expect(
      Array.from(container.querySelectorAll('button')).filter(
        (b) => b.textContent?.trim() === 'Bulk List (2)',
      ),
    ).toHaveLength(1);
    expect(container.textContent).not.toContain('Create Bulk Listings');

    unmount();
  });

  it('4. ensures every Cobalt Crown Cards demo item has a non-empty canonical rarity', () => {
    const demo = createDemoWorkspace();
    expect(demo.organization.name).toBe('Cobalt Crown Cards');
    expect(demo.inventoryItems).toHaveLength(11);

    for (const item of demo.inventoryItems) {
      expect(item.rarity?.trim()).toBeTruthy();
      expect(extractCardMetadata(item).rarity).toBeTruthy();
    }

    const byId = new Map(demo.inventoryItems.map((i) => [i.id, i]));
    expect(byId.get('inv-1')?.rarity).toBe('Special Illustration Rare');
    expect(byId.get('inv-2')?.rarity).toBe('Mythic Rare');
    expect(byId.get('inv-3')?.rarity).toBe('Manga Rare');
    expect(byId.get('inv-4')?.rarity).toBe('Enchanted');
    expect(byId.get('inv-5')?.rarity).toBe('Silver Prizm');
    expect(byId.get('inv-6')?.rarity).toBe('Legendary');
    expect(byId.get('inv-7')?.rarity).toBe('Majestic');
    expect(byId.get('inv-8')?.rarity).toBe('Common');
    expect(byId.get('inv-9')?.rarity).toBe('Mythic Rare');
    expect(byId.get('inv-10')?.rarity).toBe('Double Rare');
    expect(byId.get('inv-11')?.rarity).toBe('Double Rare');
  });

  it('5. merges identical Charizard ex rows into Qty 3 with deduplicated slot pills and keeps distinct lots expandable', () => {
    const demo = createDemoWorkspace();
    const charA = demo.inventoryItems.find((i) => i.id === 'inv-10')!;
    const charB = demo.inventoryItems.find((i) => i.id === 'inv-11')!;

    // Case A: identical card + finish + condition + location + cost/list -> single merged row, no lot toggle
    const identicalB = {
      ...charB,
      cost_basis: charA.cost_basis,
      list_price: charA.list_price,
    };
    const identicalGrouped = groupInventoryItems([charA, identicalB]);
    expect(identicalGrouped.groupedInventory).toHaveLength(1);
    expect(identicalGrouped.groupedInventory[0].quantity).toBe(3);
    expect(identicalGrouped.lotsByPrimaryId.size).toBe(0);

    const locMapSame = buildDeduplicatedLocationsMap([charA, identicalB], demo.storageLocations);
    expect(locMapSame.get(getInventoryGroupKey(charA))).toEqual([
      {itemId: charA.id, label: 'B · #006'},
    ]);

    // Case B: distinct cost/list lots or distinct locations -> single parent row with Qty 3 + 2 expandable lots
    const distinctLocB = {
      ...charB,
      location_slot: 'B-007',
    };
    const distinctGrouped = groupInventoryItems([charA, distinctLocB]);
    expect(distinctGrouped.groupedInventory).toHaveLength(1);
    expect(distinctGrouped.groupedInventory[0].quantity).toBe(3);
    expect(distinctGrouped.lotsByPrimaryId.get(charA.id)).toHaveLength(2);

    const locMapDistinct = buildDeduplicatedLocationsMap([charA, distinctLocB], demo.storageLocations);
    expect(locMapDistinct.get(getInventoryGroupKey(charA))).toEqual([
      {itemId: charA.id, label: 'B · #006'},
      {itemId: distinctLocB.id, label: 'B · #007'},
    ]);
  });
});

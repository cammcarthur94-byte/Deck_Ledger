import {describe, expect, it} from 'vitest';
import {compareNaturalSlot} from '@/src/components/ui/DataTable';
import {
  buildTransferManifestCsv,
  buildWorkspaceCsvArchive,
  buildWorkspaceJsonBackup,
  decodeBinderConfig,
  encodeBinderConfig,
  evaluatePriceGuard,
  findAgingDeadStock,
  scanCatalogPriceOutliers,
  type TransferManifest,
} from '@/src/lib/catalog/intelligence';
import {createDemoWorkspace} from '@/src/lib/demoData';

describe('Catalog Intelligence, Natural Sorting & Growth Tools', () => {
  it('sorts storage slot codes naturally (A-002 -> A-012 -> A-100 -> B-003)', () => {
    const slots = ['B-003', 'A-100', 'A-012', 'A-002', ''];
    const sorted = [...slots].sort(compareNaturalSlot);
    expect(sorted).toEqual(['A-002', 'A-012', 'A-100', 'B-003', '']);
  });

  it('flags 90+ day aging dead stock and >= 40% duplicate price outliers in demo catalog', () => {
    const demo = createDemoWorkspace();
    const aging = findAgingDeadStock(demo.inventoryItems, 90);
    expect(aging.length).toBeGreaterThanOrEqual(2);
    expect(aging.every((entry) => entry.daysInInventory >= 90)).toBe(true);

    const outliers = scanCatalogPriceOutliers(demo.inventoryItems, 0.4);
    expect(Object.keys(outliers).length).toBeGreaterThanOrEqual(1);

    const directWarning = evaluatePriceGuard(
      {
        id: 'candidate',
        category: 'Magic: The Gathering',
        title: 'Rhystic Study',
        set_name: 'Wilds of Eldraine: Enchanting Tales',
        card_number: '25',
        price: 12.0,
        market_price: 45.0,
      },
      demo.inventoryItems,
      0.4,
    );
    expect(directWarning).not.toBeNull();
    expect(directWarning?.direction).toBe('below');
  });

  it('round-trips UTF-8 Public Want-to-Sell binder links cleanly', () => {
    const encoded = encodeBinderConfig({
      shopName: 'Cobalt Crown — Pokémon & MTG',
      headline: 'Weekend Show Singles',
      contactNote: 'Ask at Booth #14',
      itemIds: ['inv-1', 'inv-2'],
      currency: 'CAD',
    });
    const decoded = decodeBinderConfig(encoded);
    expect(decoded).toEqual({
      shopName: 'Cobalt Crown — Pokémon & MTG',
      headline: 'Weekend Show Singles',
      contactNote: 'Ask at Booth #14',
      itemIds: ['inv-1', 'inv-2'],
      currency: 'CAD',
    });
  });

  it('neutralizes CSV formula injection in transfer manifests and produces complete shop backups', () => {
    const manifest: TransferManifest = {
      id: 'TRF-100001',
      createdAt: '2026-12-26T16:00:00.000Z',
      label: '=HYPERLINK("http://evil","Click")',
      fromLocationName: 'Vault A',
      toLocationName: 'Show Kit',
      items: [
        {
          inventoryItemId: 'inv-1',
          sku: 'SKU-1',
          title: '+Charizard ex',
          setName: '151',
          condition: 'NM',
          quantity: 1,
          fromLocationName: 'Vault A',
          fromSlot: 'A-001',
          toLocationName: 'Show Kit',
          toSlot: 'SK-001',
        },
      ],
    };
    const csv = buildTransferManifestCsv(manifest);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'+Charizard ex");

    const demo = createDemoWorkspace();
    const jsonBackup = JSON.parse(buildWorkspaceJsonBackup(demo));
    expect(jsonBackup.schemaVersion).toBe('deckledger-backup-v1');
    expect(jsonBackup.counts.inventoryItems).toBe(demo.inventoryItems.length);

    const csvArchive = buildWorkspaceCsvArchive(demo);
    expect(csvArchive).toContain('SECTION: INVENTORY & COST BASIS');
    expect(csvArchive).toContain('SECTION: STORAGE LOCATIONS');
    expect(csvArchive).toContain('SECTION: ORDERS & SALES HISTORY');
  });
});

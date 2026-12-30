import {describe, expect, it} from 'vitest';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {
  detectCsvImportFormat,
  exportManaPoolCsv,
  exportTcgplayerMassUpdateCsv,
  parseMarketplaceCsvImport,
} from '@/src/lib/exports/marketplaceCsv';
import {computeNextLocationSlot} from '@/src/lib/formatters';
import {
  findDuplicateGroups,
  findMissingCostItems,
  findMissingLocationItems,
  findUnpricedItems,
  mergeDuplicateGroup,
} from '@/src/lib/inventory/cleanup';
import {
  evaluateSiftCandidate,
  ruleMatchesCandidate,
  validateSiftRuleDraft,
  type SiftEvaluationCandidate,
} from '@/src/lib/sifting/siftEngine';
import type {InventoryItem, SiftBin, SiftRule} from '@/src/types/domain';

describe('Stage 4 — Location Slot Rollover', () => {
  it('increments sequentially within capacity and rolls over to existing next prefix', () => {
    const ws = createDemoWorkspace();
    // loc-a is at 50/50 with next_prefix 'B', loc-b is at 6/50
    const rollover = computeNextLocationSlot(ws.storageLocations, 'loc-a');
    expect(rollover.targetLocationId).toBe('loc-b');
    expect(rollover.slotCode).toBe('B-007');
  });

  it('auto-creates a new rollover location when next prefix does not exist yet', () => {
    const ws = createDemoWorkspace();
    const locB = ws.storageLocations.find((l) => l.id === 'loc-b')!;
    const maxedLocations = ws.storageLocations.map((l) =>
      l.id === 'loc-b' ? {...locB, last_sequence_num: locB.max_capacity} : l,
    );
    const rollover = computeNextLocationSlot(maxedLocations, 'loc-b');
    expect(rollover.slotCode).toBe('C-001');
    expect(rollover.createdLocation?.prefix).toBe('C');
    expect(rollover.updatedLocations.some((l) => l.prefix === 'C')).toBe(true);
  });
});

describe('Stage 4 — Scan & Sift Rule Engine & Safety Locks', () => {
  const bins: SiftBin[] = [
    {
      id: 'bin-rev',
      org_id: 'org-1',
      rule_set_id: 'srs-1',
      name: 'Manual Review',
      bin_code: 'REV-01',
      destination_location_id: null,
      is_system_locked: true,
      sort_order: 0,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'bin-hv',
      org_id: 'org-1',
      rule_set_id: 'srs-1',
      name: 'High-Value Showcase',
      bin_code: 'HV-01',
      destination_location_id: 'loc-b',
      is_system_locked: false,
      sort_order: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'bin-blk',
      org_id: 'org-1',
      rule_set_id: 'srs-1',
      name: 'Bulk Sort Crate',
      bin_code: 'BLK-01',
      destination_location_id: 'loc-blk',
      is_system_locked: false,
      sort_order: 2,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const rules: SiftRule[] = [
    {
      id: 'r-hv',
      org_id: 'org-1',
      rule_set_id: 'srs-1',
      target_bin_id: 'bin-hv',
      priority: 10,
      name: 'High Value Showcase',
      match_mode: 'all',
      conditions: [
        {field: 'market_price', operator: 'gte', value: 50},
        {field: 'condition', operator: 'in', value: ['NM', 'LP']},
      ],
      cumulative_actions: ['route_to_bin', 'tag_high_value'],
      category: null,
      min_market_price: 50,
      max_market_price: null,
      condition_in: ['NM', 'LP'],
      is_foil: null,
      action: 'route_to_bin',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'r-any',
      org_id: 'org-1',
      rule_set_id: 'srs-1',
      target_bin_id: 'bin-blk',
      priority: 20,
      name: 'Cheap or Non-Foil Bulk',
      match_mode: 'any',
      conditions: [
        {field: 'market_price', operator: 'lte', value: 1.5},
        {field: 'is_foil', operator: 'equals', value: false},
      ],
      cumulative_actions: ['mark_bulk'],
      category: null,
      min_market_price: null,
      max_market_price: 1.5,
      condition_in: null,
      is_foil: false,
      action: 'bulk_box',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const baseCandidate: SiftEvaluationCandidate = {
    id: 'cand-1',
    title: 'Umbreon ex',
    category: 'Pokémon',
    rarity: 'Illustration Rare',
    finish: 'holo',
    condition: 'NM',
    market_price: 120.0,
    confidence: 0.94,
    image_quality: 'clear',
  };

  it('routes low-confidence (<80%), missing rarity, unknown finish, or poor quality to Manual Review', () => {
    const lowConf = evaluateSiftCandidate({
      candidate: {...baseCandidate, confidence: 0.79},
      rules,
      bins,
      previewOnly: true,
    });
    expect(lowConf.lockedToManualReview).toBe(true);
    expect(lowConf.targetBinName).toBe('Manual Review');
    expect(lowConf.previewOnly).toBe(true);

    const missingRarity = evaluateSiftCandidate({
      candidate: {...baseCandidate, rarity: ''},
      rules,
      bins,
    });
    expect(missingRarity.lockedToManualReview).toBe(true);
    expect(missingRarity.safetyReasons).toContain('Missing rarity');

    const unknownFinish = evaluateSiftCandidate({
      candidate: {...baseCandidate, finish: 'unknown'},
      rules,
      bins,
    });
    expect(unknownFinish.lockedToManualReview).toBe(true);
    expect(unknownFinish.safetyReasons).toContain('Finish is unknown');

    const poorImage = evaluateSiftCandidate({
      candidate: {...baseCandidate, image_quality: 'heavy glare'},
      rules,
      bins,
    });
    expect(poorImage.lockedToManualReview).toBe(true);
    expect(poorImage.targetBinId).toBe('bin-rev');
  });

  it('ensures null market_price never matches numeric rules even in lte/gte comparisons', () => {
    const priceLteRule: SiftRule = {
      ...rules[1],
      match_mode: 'all',
      conditions: [{field: 'market_price', operator: 'lte', value: 1.5}],
    };
    const nullPriceCandidate: SiftEvaluationCandidate = {
      ...baseCandidate,
      market_price: null,
    };
    expect(ruleMatchesCandidate(priceLteRule, nullPriceCandidate)).toBe(false);

    const evalRes = evaluateSiftCandidate({
      candidate: nullPriceCandidate,
      rules: [rules[0], priceLteRule],
      bins,
      previewOnly: true,
    });
    expect(evalRes.targetBinId).toBe('bin-rev');
    expect(evalRes.matchedRuleId).toBeNull();
  });

  it('evaluates priority order, Match ALL / Match ANY, and cumulative metadata actions', () => {
    const matched = evaluateSiftCandidate({
      candidate: baseCandidate,
      rules,
      bins,
      previewOnly: true,
    });
    expect(matched.lockedToManualReview).toBe(false);
    expect(matched.targetBinId).toBe('bin-hv');
    expect(matched.cumulativeActions).toContain('tag_high_value');
    expect(matched.cumulativeActions).toContain('route_to_bin');

    const anyMatch = evaluateSiftCandidate({
      candidate: {...baseCandidate, market_price: 5.0, finish: 'normal', is_foil: false},
      rules,
      bins,
    });
    expect(anyMatch.targetBinId).toBe('bin-blk');
    expect(anyMatch.cumulativeActions).toContain('mark_bulk');
  });

  it('validates sift rule drafts inline', () => {
    const errs = validateSiftRuleDraft({
      target_bin_id: '',
      priority: 0,
      min_market_price: 50,
      max_market_price: 10,
      conditions: [],
    });
    expect(errs.length).toBeGreaterThanOrEqual(3);
  });
});

describe('Stage 4 — Inventory Cleanup & Duplicate Merging', () => {
  it('identifies missing cost, missing location, unpriced items, and duplicate groups', () => {
    const ws = createDemoWorkspace();
    expect(findMissingCostItems(ws.inventoryItems).some((i) => i.id === 'inv-9')).toBe(true);
    expect(findMissingLocationItems(ws.inventoryItems).some((i) => i.id === 'inv-9')).toBe(true);
    expect(findUnpricedItems(ws.inventoryItems).some((i) => i.id === 'inv-9')).toBe(true);

    const dupGroups = findDuplicateGroups(ws.inventoryItems);
    expect(dupGroups).toHaveLength(1);
    expect(dupGroups[0].totalQuantity).toBe(3);
    expect(dupGroups[0].highestListPrice).toBe(21.0);
  });

  it('merges duplicate cards by summing quantity, keeping highest list price, and preserving notes', () => {
    const ws = createDemoWorkspace();
    const dupGroup = findDuplicateGroups(ws.inventoryItems)[0];
    const {mergedItem, deleteIds} = mergeDuplicateGroup(dupGroup.items);

    expect(mergedItem.quantity).toBe(3);
    expect(mergedItem.list_price).toBe(21.0);
    expect(mergedItem.notes).toContain('Binder pull sleeve #3.');
    expect(mergedItem.notes).toContain('Clean corners, counter buy.');
    expect(deleteIds).toHaveLength(1);
  });

  it('does not flag copies stored in different locations or slots as duplicates', () => {
    const ws = createDemoWorkspace();
    const [first, second] = findDuplicateGroups(ws.inventoryItems)[0].items;
    const separated = ws.inventoryItems.map((item) =>
      item.id === second.id
        ? {...item, location_id: 'loc-a', location_slot: 'A-012'}
        : item,
    );
    expect(findDuplicateGroups(separated)).toHaveLength(0);

    const diffSlotSameBox = ws.inventoryItems.map((item) =>
      item.id === second.id ? {...item, location_slot: 'B-099'} : item,
    );
    expect(findDuplicateGroups(diffSlotSameBox)).toHaveLength(0);
    expect(first.location_id).toBe('loc-b');
  });
});

describe('Stage 4 — Marketplace CSV Export & Import Formats', () => {
  const sampleItems: InventoryItem[] = [
    {
      id: '1',
      org_id: 'org-1',
      sku: 'MTG-1',
      category: 'Magic: The Gathering',
      title: 'Sol Ring',
      set_name: 'Commander',
      card_number: '100',
      condition: 'NM',
      finish: 'normal',
      grading_company: null,
      grade_value: null,
      quantity: 3,
      is_bulk: false,
      cost_basis: 0.5,
      market_price: 1.5,
      list_price: 1.75,
      location_id: null,
      location_slot: null,
      image_url: null,
      status: 'in_stock',
      notes: '',
      tcgplayer_id: '123456',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: '2',
      org_id: 'org-1',
      sku: 'MTG-1-DUP',
      category: 'Magic: The Gathering',
      title: 'Sol Ring',
      set_name: 'Commander',
      card_number: '100',
      condition: 'NM',
      finish: 'normal',
      grading_company: null,
      grade_value: null,
      quantity: 2,
      is_bulk: false,
      cost_basis: 0.5,
      market_price: 1.5,
      list_price: 0,
      location_id: null,
      location_slot: null,
      image_url: null,
      status: 'in_stock',
      notes: '',
      tcgplayer_id: '123456',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: '3',
      org_id: 'org-1',
      sku: 'PKM-1',
      category: 'Pokémon',
      title: 'Pikachu',
      set_name: 'Base',
      card_number: '58',
      condition: 'NM',
      finish: 'normal',
      grading_company: null,
      grade_value: null,
      quantity: 4,
      is_bulk: false,
      cost_basis: 0.1,
      market_price: 0.0,
      list_price: 0.0,
      location_id: null,
      location_slot: null,
      image_url: null,
      status: 'in_stock',
      notes: '',
      tcgplayer_id: '654321',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  it('exports TCGplayer Mass Update with exact headers, deduplication, min $0.01 clamping, and Pro columns', () => {
    const basic = exportTcgplayerMassUpdateCsv(sampleItems);
    const lines = basic.csvText.split('\r\n');
    expect(lines[0]).toBe('TCGplayer Id,Add to Quantity,TCG Marketplace Price');
    expect(lines[1]).toBe('123456,5,1.75');
    expect(lines[2]).toBe('654321,4,0.01');
    expect(basic.warnings.some((w) => w.includes('Deduplicated TCGplayer Id 123456'))).toBe(true);
    expect(basic.warnings.some((w) => w.includes('clamped to minimum $0.01'))).toBe(true);

    const pro = exportTcgplayerMassUpdateCsv(sampleItems, {includeProColumns: true});
    expect(pro.csvText.split('\r\n')[0]).toBe(
      'TCGplayer Id,Add to Quantity,TCG Marketplace Price,My Store Reserve Quantity,My Store Price',
    );
  });

  it('exports Mana Pool tcgplayer_portal (MTG only) and tcgplayer_app with replace quantities reminder', () => {
    const portal = exportManaPoolCsv(sampleItems, {
      mode: 'tcgplayer_portal',
      includeProColumns: true,
    });
    const portalLines = portal.csvText.split('\r\n');
    expect(portalLines[0]).toBe(
      'TCGPlayer Id,Total Quantity,TCG Marketplace Price,My Store Price',
    );
    expect(portal.rowCount).toBe(1);
    expect(portal.reminder).toContain('Replace existing quantities');
    expect(portal.warnings.some((w) => w.includes('Magic: The Gathering only'))).toBe(true);

    const appCsv = exportManaPoolCsv(sampleItems, {mode: 'tcgplayer_app'});
    const appLines = appCsv.csvText.split('\r\n');
    expect(appLines[0]).toBe('SKU,Quantity,Price Each');
    expect(appCsv.rowCount).toBe(3);
    expect(appCsv.reminder).toContain('Replace existing quantities');
  });

  it('auto-detects and parses TCGplayer, Mana Pool, SortSwift, TCG Automate, and Generic CSVs', () => {
    expect(
      detectCsvImportFormat(['TCGplayer Id', 'Add to Quantity', 'TCG Marketplace Price']),
    ).toBe('tcgplayer_mass_update');
    expect(
      detectCsvImportFormat(['TCGPlayer Id', 'Total Quantity', 'TCG Marketplace Price']),
    ).toBe('mana_pool_portal');
    expect(detectCsvImportFormat(['SKU', 'Quantity', 'Price Each'])).toBe('mana_pool_app');
    expect(detectCsvImportFormat(['Card Name', 'Collector Number', 'Foil', 'Price'])).toBe(
      'sortswift',
    );
    expect(detectCsvImportFormat(['Product Name', 'Expansion', 'Market Price', 'Qty'])).toBe(
      'tcg_automate',
    );

    const parsedSortSwift = parseMarketplaceCsvImport(
      'Card Name,Expansion,Collector Number,Foil,Quantity,Price\nBlack Lotus,Alpha,232,false,1,15000.00',
    );
    expect(parsedSortSwift.detectedFormat).toBe('sortswift');
    expect(parsedSortSwift.rows[0].title).toBe('Black Lotus');
    expect(parsedSortSwift.rows[0].finish).toBe('normal');
    expect(parsedSortSwift.rows[0].listPrice).toBe(15000);

    const parsedPortal = parseMarketplaceCsvImport(
      'TCGPlayer Id,Total Quantity,TCG Marketplace Price\n498441,2,92.00',
    );
    expect(parsedPortal.detectedFormat).toBe('mana_pool_portal');
    expect(parsedPortal.rows[0].category).toBe('Magic: The Gathering');
    expect(parsedPortal.rows[0].tcgplayerId).toBe('498441');
  });
});

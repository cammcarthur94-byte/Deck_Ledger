import {describe, expect, it} from 'vitest';
import {
  buildInitialColumnMapping,
  buildProblemRowsCsv,
  detectCsvImportPreset,
  mapAndValidateCsvRows,
  normalizeConditionValue,
  normalizeFinishValue,
  parseRawCsvTable,
  planInventoryImportBatch,
  sanitizeCsvExportCell,
} from '@/src/lib/inventory/csvImporter';
import type {InventoryItem, Organization, StorageLocation} from '@/src/types/domain';

const ORG: Organization = {
  id: 'org-test',
  name: 'Test LGS',
  slug: 'test-lgs',
  plan_tier: 'starter',
  billing_status: 'active',
  currency: 'CAD',
  base_currency: 'CAD',
  fx_rates_json: {USD: 1, CAD: 1.38, EUR: 0.92},
  fx_buffer_pct: 2,
  created_by: null,
  created_at: '2026-12-28T00:00:00.000Z',
  updated_at: '2026-12-28T00:00:00.000Z',
};

const LOCATIONS: StorageLocation[] = [
  {
    id: 'loc-1',
    org_id: ORG.id,
    name: 'Singles Cabinet A',
    zone: 'Front Counter',
    prefix: 'SCA',
    last_sequence_num: 10,
    max_capacity: 500,
    next_prefix: null,
    is_active: true,
    created_at: '2026-12-28T00:00:00.000Z',
    updated_at: '2026-12-28T00:00:00.000Z',
  },
];

describe('CSV Inventory Importer', () => {
  it('auto-detects TCGplayer, ManaBox, Collectr, Moxfield, DeckLedger, and Custom CSV presets', () => {
    expect(
      detectCsvImportPreset([
        'TCGplayer Id',
        'Product Name',
        'Set Name',
        'Number',
        'Condition',
        'Add to Quantity',
      ]),
    ).toBe('tcgplayer');

    expect(
      detectCsvImportPreset([
        'Name',
        'Set code',
        'Set name',
        'Collector number',
        'Foil',
        'Quantity',
        'Condition',
        'Language',
        'Purchase price',
      ]),
    ).toBe('manabox');

    expect(
      detectCsvImportPreset([
        'Product Name',
        'Set',
        'Card Number',
        'Variance',
        'Quantity',
        'Average Cost Paid',
      ]),
    ).toBe('collectr');

    expect(
      detectCsvImportPreset([
        'Count',
        'Name',
        'Edition',
        'Collector Number',
        'Foil',
        'Condition',
        'Language',
      ]),
    ).toBe('moxfield');

    expect(
      detectCsvImportPreset([
        'Title',
        'Game',
        'Set Name',
        'Set Code',
        'Collector Number',
        'Quantity',
        'Purchase Cost',
        'Market Price',
      ]),
    ).toBe('deckledger');

    expect(detectCsvImportPreset(['Card Title', 'Stock', 'Bin'])).toBe('custom');
  });

  it('normalizes conditions and finishes consistently', () => {
    expect(normalizeConditionValue('NM')).toBe('Near Mint');
    expect(normalizeConditionValue('near-mint')).toBe('Near Mint');
    expect(normalizeConditionValue('LP')).toBe('Lightly Played');
    expect(normalizeConditionValue('MP')).toBe('Moderately Played');
    expect(normalizeConditionValue('HP')).toBe('Heavily Played');
    expect(normalizeConditionValue('DMG')).toBe('Damaged');

    expect(normalizeFinishValue('foil')).toBe('Foil');
    expect(normalizeFinishValue('true')).toBe('Foil');
    expect(normalizeFinishValue('nonfoil')).toBe('Normal');
    expect(normalizeFinishValue('reverse_holo')).toBe('Reverse Holo');
    expect(normalizeFinishValue('etched')).toBe('Etched');
  });

  it('flags invalid rows with exact row numbers and escapes formula injection in problem CSV', () => {
    const csv = [
      'Name,Set code,Collector number,Foil,Quantity,Condition,Purchase price',
      '"=HYPERLINK(""http://evil.test"")",DMU,107,foil,0,NM,12.50',
      ',DMU,108,normal,2,LP,-5',
      '"Sheoldred, the Apocalypse",DMU,107,foil,3,NM,45.00',
    ].join('\n');

    const table = parseRawCsvTable(csv);
    const preset = detectCsvImportPreset(table.headers);
    expect(preset).toBe('manabox');

    const mapping = buildInitialColumnMapping(table.headers, preset);
    const mapped = mapAndValidateCsvRows({
      headers: table.headers,
      rows: table.rows,
      mapping,
      defaults: {
        game: 'Magic: The Gathering',
        condition: 'Near Mint',
        language: 'English',
        finish: 'Normal',
        currency: 'CAD',
        defaultLocationId: 'loc-1',
      },
    });

    expect(mapped).toHaveLength(3);
    expect(mapped[0].rowNumber).toBe(2);
    expect(mapped[0].validationStatus).toBe('invalid');
    expect(mapped[0].validationErrors).toContain('Quantity must be at least 1');

    expect(mapped[1].rowNumber).toBe(3);
    expect(mapped[1].validationStatus).toBe('invalid');
    expect(mapped[1].validationErrors).toContain('Missing card title');
    expect(mapped[1].validationErrors).toContain('Purchase cost must be >= 0');

    expect(mapped[2].validationStatus).toBe('valid');
    expect(mapped[2].title).toBe('Sheoldred, the Apocalypse');
    expect(mapped[2].finish).toBe('Foil');
    expect(mapped[2].condition).toBe('Near Mint');

    const problemCsv = buildProblemRowsCsv(mapped);
    expect(problemCsv).toContain("'=HYPERLINK");
    expect(sanitizeCsvExportCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvExportCell('-1+1')).toBe("'-1+1");
    expect(sanitizeCsvExportCell('@cmd')).toBe("'@cmd");
  });

  it('merges duplicate rows when duplicateMode is merge and creates separate rows when separate', () => {
    const existing: InventoryItem[] = [
      {
        id: 'inv-1',
        org_id: ORG.id,
        sku: 'MTG-DMU-107',
        category: 'Magic: The Gathering',
        title: 'Sheoldred, the Apocalypse',
        set_name: 'Dominaria United',
        card_number: '107',
        condition: 'Near Mint',
        finish: 'Foil',
        language: 'English',
        grading_company: null,
        grade_value: null,
        quantity: 2,
        is_bulk: false,
        cost_basis: 40,
        market_price: 70,
        list_price: 70,
        location_id: 'loc-1',
        location_slot: 'SCA-01',
        image_url: null,
        status: 'in_stock',
        notes: '',
        created_at: '2026-12-28T00:00:00.000Z',
        updated_at: '2026-12-28T00:00:00.000Z',
      },
    ];

    const table = parseRawCsvTable(
      [
        'Title,Game,Set Name,Set Code,Collector Number,Finish,Condition,Language,Quantity,Location',
        'Sheoldred the Apocalypse,Magic: The Gathering,Dominaria United,DMU,107,foil,NM,EN,3,Singles Cabinet A',
        'Atraxa Grand Unifier,Magic: The Gathering,Phyrexia: All Will Be One,ONE,196,normal,NM,EN,1,Singles Cabinet A',
        'Atraxa Grand Unifier,Magic: The Gathering,Phyrexia: All Will Be One,ONE,196,normal,NM,EN,2,Singles Cabinet A',
      ].join('\n'),
    );

    const mapped = mapAndValidateCsvRows({
      headers: table.headers,
      rows: table.rows,
      mapping: buildInitialColumnMapping(table.headers, 'deckledger'),
      defaults: {
        game: 'Magic: The Gathering',
        condition: 'Near Mint',
        language: 'English',
        finish: 'Normal',
        currency: 'CAD',
        defaultLocationId: 'loc-1',
      },
    });

    const mergePlan = planInventoryImportBatch({
      orgId: ORG.id,
      rows: mapped,
      existingItems: existing,
      locations: LOCATIONS,
      defaultLocationId: 'loc-1',
      duplicateMode: 'merge',
      organization: ORG,
    });

    expect(mergePlan.updates).toHaveLength(1);
    expect(mergePlan.updates[0].id).toBe('inv-1');
    expect(mergePlan.updates[0].quantity).toBe(5);
    expect(mergePlan.inserts).toHaveLength(1);
    expect(mergePlan.inserts[0].quantity).toBe(3);
    expect(mergePlan.addedCount).toBe(1);
    expect(mergePlan.mergedCount).toBe(2);

    const separatePlan = planInventoryImportBatch({
      orgId: ORG.id,
      rows: mapped,
      existingItems: existing,
      locations: LOCATIONS,
      defaultLocationId: 'loc-1',
      duplicateMode: 'separate',
      organization: ORG,
    });

    expect(separatePlan.updates).toHaveLength(0);
    expect(separatePlan.inserts).toHaveLength(3);
    expect(separatePlan.addedCount).toBe(3);
    expect(separatePlan.mergedCount).toBe(0);
  });
});

import {describe, expect, it} from 'vitest';
import {detectImportSource} from '@/src/lib/csv/importPresets';
import {
  buildImportLocation,
  normalizeConditionAndFinish,
  normalizeFinish,
  normalizeGame,
  normalizeImageUrl,
  parseMoney,
  parseQuantity,
} from '@/src/lib/csv/importNormalizers';
import {
  applyImportPricingOptions,
  isolateImportRecords,
  normalizeImportRecord,
  resolveImportConflicts,
  type ExistingImportItem,
  type NormalizedCompetitorRow,
} from '@/src/lib/csv/importEngine';
import type {MappedCsvImportRow} from '@/src/lib/inventory/csvImporter';
import type {RepricingRule} from '@/src/types/domain';

describe('detectImportSource source presets', () => {
  it('detects SortSwift exports', () => {
    const result = detectImportSource([
      'Card Name',
      'Set',
      'Number',
      'Rarity',
      'Game',
      'Condition',
      'Finish',
      'Language',
      'Quantity',
      'SKU',
      'Cost',
      'Price',
      'Market Value',
      'Remarks (Bin / Location)',
      'Bin Index',
      'Front Image URL',
    ]);
    expect(result.presetId).toBe('sortswift');
    expect(result.confidence).not.toBe('low');
    expect(result.suggestedMapping.title).toBe('Card Name');
    expect(result.suggestedMapping.location_name).toBe('Remarks (Bin / Location)');
    expect(result.suggestedMapping.location_slot).toBe('Bin Index');
    expect(result.suggestedMapping.image_url).toBe('Front Image URL');
  });

  it('detects CardUploader exports', () => {
    const result = detectImportSource([
      'Card Name',
      'Set',
      'Number',
      'Condition',
      'Finish',
      'Grade',
      'Base Price',
      'User SKU',
      'Quantity',
      'Batch',
      'Position',
      'Image URL',
    ]);
    expect(result.presetId).toBe('carduploader');
    expect(result.suggestedMapping.list_price).toBe('Base Price');
    expect(result.suggestedMapping.sku).toBe('User SKU');
    expect(result.suggestedMapping.location_name).toBe('Batch');
    expect(result.suggestedMapping.location_slot).toBe('Position');
  });

  it('detects TCG Automate exports', () => {
    const result = detectImportSource([
      'Title',
      'Set Name',
      'Card Number',
      'Game',
      'Language',
      'Rarity',
      'Condition',
      'Finish',
      'Grade',
      'Quantity',
      'Market Price',
      'List Price',
      'Cost',
      'Bin',
      'SKU',
    ]);
    expect(result.presetId).toBe('tcgautomate');
    expect(result.suggestedMapping.location_name).toBe('Bin');
    expect(result.suggestedMapping.market_price).toBe('Market Price');
    expect(result.suggestedMapping.list_price).toBe('List Price');
  });

  it('detects TCGplayer Seller Portal exports', () => {
    const result = detectImportSource([
      'TCGplayer Id',
      'Product Line',
      'Set Name',
      'Product Name',
      'Number',
      'Rarity',
      'Condition',
      'Total Quantity',
      'TCG Marketplace Price',
      'TCG Market Price',
    ]);
    expect(result.presetId).toBe('tcgplayer');
    expect(result.suggestedMapping.tcgplayer_id).toBe('TCGplayer Id');
    expect(result.suggestedMapping.game).toBe('Product Line');
    expect(result.suggestedMapping.quantity).toBe('Total Quantity');
    expect(result.suggestedMapping.list_price).toBe('TCG Marketplace Price');
  });

  it('detects ManaBox exports with MTG default', () => {
    const result = detectImportSource([
      'Name',
      'Set name',
      'Collector number',
      'Foil',
      'Rarity',
      'Quantity',
      'Scryfall ID',
      'Purchase price',
      'Condition',
      'Language',
    ]);
    expect(result.presetId).toBe('manabox');
    expect(result.suggestedMapping.set_name).toBe('Set name');
    expect(result.suggestedMapping.finish).toBe('Foil');
    expect(result.suggestedMapping.scryfall_id).toBe('Scryfall ID');
    expect(result.suggestedMapping.purchase_cost).toBe('Purchase price');
  });

  it('detects Shopify Products CSV exports', () => {
    const result = detectImportSource([
      'Title',
      'Variant SKU',
      'Variant Price',
      'Cost per item',
      'Variant Inventory Qty',
      'Image Src',
      'Tags',
      'Type',
    ]);
    expect(result.presetId).toBe('shopify');
    expect(result.suggestedMapping.sku).toBe('Variant SKU');
    expect(result.suggestedMapping.list_price).toBe('Variant Price');
    expect(result.suggestedMapping.purchase_cost).toBe('Cost per item');
    expect(result.suggestedMapping.image_url).toBe('Image Src');
  });

  it('falls back to Custom with fuzzy synonyms for unknown spreadsheets', () => {
    const result = detectImportSource(['Card', 'Qty', 'Paid', 'Shelf', 'Mystery']);
    expect(result.presetId).toBe('custom');
    expect(result.confidence).toBe('low');
    expect(result.suggestedMapping.title).toBe('Card');
    expect(result.suggestedMapping.quantity).toBe('Qty');
    expect(result.suggestedMapping.purchase_cost).toBe('Paid');
    expect(result.suggestedMapping.location_name).toBe('Shelf');
    expect(result.unmappedHeaders).toContain('Mystery');
  });
});

describe('import normalizers', () => {
  it('splits embedded condition and finish values', () => {
    expect(normalizeConditionAndFinish('Near Mint Foil')).toEqual({
      condition: 'NM',
      inferredFinish: 'holo',
    });
    expect(normalizeConditionAndFinish('Near Mint')).toEqual({condition: 'NM'});
    expect(normalizeConditionAndFinish('NM-MT')).toEqual({condition: 'NM'});
    expect(normalizeConditionAndFinish('LP Reverse Holo')).toEqual({
      condition: 'LP',
      inferredFinish: 'reverse_holo',
    });
    expect(normalizeConditionAndFinish('Lightly Played')).toEqual({condition: 'LP'});
    expect(normalizeConditionAndFinish('Moderately Played')).toEqual({condition: 'MP'});
    expect(normalizeConditionAndFinish('Heavily Played')).toEqual({condition: 'HP'});
    expect(normalizeConditionAndFinish('Damaged')).toEqual({condition: 'DMG'});
    expect(normalizeConditionAndFinish('Mint')).toEqual({condition: 'NM'});
  });

  it('normalizes finish aliases', () => {
    expect(normalizeFinish('Normal')).toBe('normal');
    expect(normalizeFinish('Non-Foil')).toBe('normal');
    expect(normalizeFinish('')).toBe('normal');
    expect(normalizeFinish('Foil')).toBe('holo');
    expect(normalizeFinish('Holofoil')).toBe('holo');
    expect(normalizeFinish('Holo')).toBe('holo');
    expect(normalizeFinish('Reverse Holofoil')).toBe('reverse_holo');
    expect(normalizeFinish('Reverse Holo')).toBe('reverse_holo');
    expect(normalizeFinish('Etched')).toBe('etched');
    expect(normalizeFinish('Cold Foil')).toBe('cold_foil');
  });

  it('normalizes game aliases', () => {
    expect(normalizeGame('MTG')).toBe('Magic: The Gathering');
    expect(normalizeGame('Magic')).toBe('Magic: The Gathering');
    expect(normalizeGame('Pokemon')).toBe('Pokémon');
    expect(normalizeGame('YGO')).toBe('Yu-Gi-Oh!');
    expect(normalizeGame('Yu-Gi-Oh')).toBe('Yu-Gi-Oh!');
    expect(normalizeGame('Lorcana')).toBe('Disney Lorcana');
    expect(normalizeGame('One Piece')).toBe('One Piece');
    expect(normalizeGame('FAB')).toBe('Flesh and Blood');
    expect(normalizeGame('SWU')).toBe('Star Wars: Unlimited');
    expect(normalizeGame('Sports')).toBe('Sports Cards');
  });

  it('parses money and quantity safely', () => {
    expect(parseMoney('$1,234.50')).toBe(1234.5);
    expect(parseMoney('CA$ 12.50')).toBe(12.5);
    expect(parseMoney('US$4.25')).toBe(4.25);
    expect(parseMoney('€12.50')).toBe(12.5);
    expect(parseMoney('£3.00')).toBe(3);
    expect(parseMoney('-5')).toBeNull();
    expect(parseMoney('not-a-price')).toBeNull();

    expect(parseQuantity('')).toEqual({quantity: 1, warning: 'Missing quantity; defaulted to 1'});
    expect(parseQuantity('-2').quantity).toBe(0);
    expect(parseQuantity('-2').warning).toBeTruthy();
    expect(parseQuantity('abc').quantity).toBe(0);
    expect(parseQuantity('4').quantity).toBe(4);
  });

  it('validates image URLs', () => {
    expect(normalizeImageUrl('https://cdn.sortswift.com/card.jpg')).toBe(
      'https://cdn.sortswift.com/card.jpg',
    );
    expect(normalizeImageUrl('/local/path/card.jpg')).toBeNull();
    expect(normalizeImageUrl('C:\\cards\\card.jpg')).toBeNull();
    expect(normalizeImageUrl('http://insecure.example/card.jpg')).toBeNull();
    expect(normalizeImageUrl('data:image/png;base64,abc')).toBeNull();
  });
});

describe('chaos inventory locations', () => {
  it('builds SortSwift Remarks + Bin Index coordinates', () => {
    const row = normalizeImportRecord(
      {
        'Card Name': 'Sol Ring',
        'Remarks (Bin / Location)': 'Cabinet A',
        'Bin Index': '10',
        Quantity: '2',
        Cost: '$1.25',
      },
      {
        title: 'Card Name',
        quantity: 'Quantity',
        purchase_cost: 'Cost',
        location_name: 'Remarks (Bin / Location)',
        location_slot: 'Bin Index',
      },
    );
    expect(row.location_name).toBe('Cabinet A');
    expect(row.location_slot).toBe('10');
    expect(row.pick_sequence).toBe(10);
    expect(row.purchase_cost).toBe(1.25);
  });

  it('builds CardUploader Batch + Position coordinates', () => {
    const row = normalizeImportRecord(
      {
        'Card Name': 'Llanowar Elves',
        Batch: 'A',
        Position: '10',
        Quantity: '1',
      },
      {
        title: 'Card Name',
        quantity: 'Quantity',
        location_name: 'Batch',
        location_slot: 'Position',
      },
    );
    expect(row.location_name).toBe('Batch-A');
    expect(row.location_slot).toBe('10');
    expect(row.pick_sequence).toBe(10);

    const direct = buildImportLocation({batch: 'Batch-B', position: '7'});
    expect(direct.coordinate).toBe('Batch-B / 7');
    expect(direct.pickSequence).toBe(7);
  });
});

function makeRow(overrides: Partial<NormalizedCompetitorRow> = {}): NormalizedCompetitorRow {
  return {
    rowNumber: 2,
    title: 'Sol Ring',
    quantity: 3,
    game: 'Magic: The Gathering',
    set_name: 'Commander Masters',
    card_number: '98',
    condition: 'NM',
    finish: 'holo',
    rarity: 'Uncommon',
    language: 'English',
    sku: 'SKU-1',
    grade: null,
    list_price: 9.5,
    market_price: 8,
    purchase_cost: 3,
    location_name: 'Cabinet A',
    location_slot: '10',
    pick_sequence: 10,
    image_url: null,
    tcgplayer_id: null,
    notes: '',
    validationStatus: 'valid',
    validationErrors: [],
    warnings: [],
    rawRow: {},
    ...overrides,
  };
}

const existing: ExistingImportItem[] = [
  {
    id: 'existing-1',
    sku: 'SKU-1',
    category: 'Magic: The Gathering',
    set_name: 'Commander Masters',
    card_number: '98',
    condition: 'NM',
    finish: 'holo',
    grade_value: null,
    quantity: 2,
    list_price: 5,
    purchase_cost: 2,
  },
];

describe('conflict handling and malformed row isolation', () => {
  it('add_new always inserts new rows', () => {
    const plan = resolveImportConflicts([makeRow()], existing, 'add_new');
    expect(plan.inserts).toHaveLength(1);
    expect(plan.updates).toHaveLength(0);
    expect(plan.addedCount).toBe(1);
  });

  it('merge_qty matches by SKU and increments quantity', () => {
    const plan = resolveImportConflicts([makeRow({quantity: 3})], existing, 'merge_qty');
    expect(plan.inserts).toHaveLength(0);
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0]?.existingId).toBe('existing-1');
    expect(plan.updates[0]?.quantity).toBe(5);
    expect(plan.matchedCount).toBe(1);
  });

  it('merge_qty falls back to game + set + number + condition + finish + grade', () => {
    const plan = resolveImportConflicts(
      [
        makeRow({
          sku: 'DIFFERENT-SKU',
          quantity: 2,
          grade: null,
        }),
      ],
      existing,
      'merge_qty',
    );
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0]?.quantity).toBe(4);
  });

  it('update_by_sku overwrites quantity, prices, and location on matching SKUs', () => {
    const plan = resolveImportConflicts(
      [makeRow({quantity: 7, list_price: 12.5, purchase_cost: 4, location_name: 'Binder B'})],
      existing,
      'update_by_sku',
    );
    expect(plan.inserts).toHaveLength(0);
    expect(plan.updates[0]?.quantity).toBe(7);
    expect(plan.updates[0]?.patch.list_price).toBe(12.5);
    expect(plan.updates[0]?.patch.purchase_cost).toBe(4);
    expect(plan.updates[0]?.patch.location_name).toBe('Binder B');
  });

  it('applies market and Price Rule pricing only to rows missing a CSV price', () => {
    const currencyCtx = {baseCurrency: 'USD' as const, fxBufferPct: 0, fxRates: {USD: 1, CAD: 1, EUR: 1}};
    const rule = {
      id: 'rule-1',
      org_id: 'org-1',
      name: 'Market Match',
      platform: 'ebay',
      platforms: ['ebay'],
      category: null,
      condition_filter: null,
      language_filter: 'ALL',
      min_market_price: null,
      max_market_price: null,
      strategy: 'match_market',
      adjustment_value: 0,
      min_margin_percent: 0,
      floor_price: 0,
      auto_apply: true,
      is_active: true,
      created_at: '',
      updated_at: '',
    } as unknown as RepricingRule;
    const baseRow = {
      rowNumber: 2,
      title: 'Sol Ring',
      quantity: 1,
      game: 'Magic: The Gathering',
      set_name: 'Commander Masters',
      set_code: 'CMM',
      collector_number: '98',
      rarity: 'Uncommon',
      finish: 'Normal',
      condition: 'Near Mint',
      language: 'English',
      purchase_cost: 3,
      currency: 'USD' as const,
      market_price: 10,
      market_price_usd: 10,
      list_price: null,
      quantity_delta: null,
      reserved_qty: null,
      store_price: null,
      image_url: null,
      location_name: 'Bin A',
      location_slot: '',
      sku: 'SKU-1',
      deckledger_id: null,
      tcgplayer_id: null,
      notes: '',
      grading_company: null,
      grade_value: null,
      validationStatus: 'valid' as const,
      validationErrors: [],
      matchStatus: 'matched' as const,
      rawRow: {},
    } as unknown as MappedCsvImportRow;
    const pricedRow = {...baseRow, rowNumber: 3, list_price: 25} as MappedCsvImportRow;

    const keepCsv = applyImportPricingOptions([baseRow, pricedRow], {
      mode: 'csv',
      rules: [rule],
      feeConfigs: [],
      currencyCtx,
    });
    expect(keepCsv[0]?.list_price).toBeNull();
    expect(keepCsv[1]?.list_price).toBe(25);

    const market = applyImportPricingOptions([baseRow, pricedRow], {
      mode: 'market',
      rules: [rule],
      feeConfigs: [],
      currencyCtx,
    });
    expect(market[0]?.list_price).toBe(10);
    expect(market[1]?.list_price).toBe(25);

    const rulePriced = applyImportPricingOptions([baseRow, pricedRow], {
      mode: 'rule',
      selectedRuleId: 'rule-1',
      rules: [rule],
      feeConfigs: [],
      currencyCtx,
    });
    expect(rulePriced[0]?.list_price).toBe(10.49);
    expect(rulePriced[1]?.list_price).toBe(25);
  });

  it('isolates malformed rows without aborting valid rows', () => {
    const mapping = {
      title: 'Card Name',
      quantity: 'Quantity',
      condition: 'Condition',
      purchase_cost: 'Cost',
      location_name: 'Location',
    };
    const result = isolateImportRecords(
      [
        {'Card Name': 'Pikachu', Quantity: '2', Condition: 'Near Mint Foil', Cost: '$2.50', Location: 'Bin A'},
        {'Card Name': '', Quantity: '1', Condition: 'Near Mint', Cost: '1', Location: 'Bin A'},
        {'Card Name': 'Bad Qty', Quantity: '-5', Condition: 'LP', Cost: '1', Location: 'Bin B'},
        {'Card Name': 'Bad Cost', Quantity: '1', Condition: 'MP', Cost: 'free', Location: 'Bin C'},
      ],
      mapping,
    );
    expect(result.valid).toHaveLength(1);
    expect(result.valid[0]?.title).toBe('Pikachu');
    expect(result.valid[0]?.condition).toBe('NM');
    expect(result.valid[0]?.finish).toBe('holo');
    expect(result.invalid).toHaveLength(3);
    expect(result.invalid.map((row) => row.rowNumber)).toEqual([3, 4, 5]);
    expect(result.invalid[1]?.validationErrors.join(' ')).toMatch(/negative/i);
  });
});

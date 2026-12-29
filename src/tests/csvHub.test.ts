import {describe, expect, it} from 'vitest';
import {
  buildManaPoolManaBoxCsv,
  buildManaPoolNativeCsv,
  buildShopifyProductsCsv,
  CSV_INVENTORY_COLUMNS,
  CSV_ORDERS_COLUMNS,
  CSV_SCAN_ITEMS_COLUMNS,
  fetchKeysetPaginated,
  runCsvExport,
} from '@/src/lib/csv/csvExporter';
import {parseCsvAsync} from '@/src/lib/csv/csvParserWorker';
import {buildTemplateCsv, CSV_TEMPLATES} from '@/src/lib/csv/csvTemplates';
import {
  buildGenericProblemRowsCsv,
  buildInitialColumnMapping,
  buildLocationsColumnMapping,
  buildSalesColumnMapping,
  computeInventoryImportDiffSummary,
  detectAmbiguousSalesDates,
  detectCsvDelimiter,
  detectCsvImportPreset,
  mapAndValidateCsvRows,
  mapAndValidateLocationsCsvRows,
  mapAndValidateSalesCsvRows,
  mapDeckLedgerConditionToManaPoolManaBox,
  mapManaBoxConditionForManaPool,
  normalizeConditionValue,
  normalizeFinishValue,
  normalizeLanguageValue,
  parseRawCsvTable,
  parseSalesOrderDate,
  planInventoryImportBatch,
  sanitizeCsvExportCell,
  sanitizeHttpsImageUrl,
  splitConditionAndFinish,
} from '@/src/lib/inventory/csvImporter';
import type {Organization, TenantWorkspace} from '@/src/types/domain';

const ORG: Organization = {
  id: 'org-hub-test',
  name: 'DeckLedger Test Shop',
  slug: 'deckledger-test-shop',
  plan_tier: 'starter',
  billing_status: 'active',
  currency: 'USD',
  base_currency: 'USD',
  fx_rates_json: {USD: 1, CAD: 1.38, EUR: 0.92},
  fx_buffer_pct: 2,
  created_by: null,
  created_at: '2026-12-28T00:00:00.000Z',
  updated_at: '2026-12-28T00:00:00.000Z',
};

const BASE_WORKSPACE: TenantWorkspace = {
  organization: ORG,
  members: [],
  storageLocations: [
    {
      id: 'loc-a',
      org_id: ORG.id,
      name: 'Singles Cabinet A',
      zone: 'Front Counter',
      prefix: 'SCA',
      last_sequence_num: 1,
      max_capacity: 500,
      next_prefix: null,
      is_active: true,
      created_at: '2026-12-28T00:00:00.000Z',
      updated_at: '2026-12-28T00:00:00.000Z',
    },
  ],
  inventoryItems: [
    {
      id: 'inv-1',
      org_id: ORG.id,
      sku: 'PKM-OBF-125',
      category: 'Pokémon',
      title: '=HYPERLINK("http://evil.com","Charizard ex")',
      set_name: 'Obsidian Flames',
      card_number: '125/197',
      condition: 'Near Mint',
      finish: 'Holo',
      language: 'English',
      grading_company: null,
      grade_value: null,
      quantity: 2,
      is_bulk: false,
      cost_basis: 4.5,
      purchase_cost: 4.5,
      market_price: 8.25,
      market_price_usd: 8.25,
      list_price: 8.25,
      location_id: 'loc-a',
      location_slot: 'SCA-001',
      image_url: null,
      status: 'in_stock',
      notes: '+SUM(1,1)',
      tcgplayer_id: '509949',
      created_at: '2026-12-28T00:00:00.000Z',
      updated_at: '2026-12-28T00:00:00.000Z',
    },
  ],
  marketplaceConnections: [],
  marketplaceListings: [],
  orders: [
    {
      id: 'ord-1',
      org_id: ORG.id,
      platform: 'ebay',
      external_order_id: 'EBAY-9001',
      buyer_name: '@evilbuyer',
      status: 'shipped',
      subtotal: 20,
      shipping_amount: 4,
      fee_amount: 2.6,
      total_amount: 24,
      currency: 'USD',
      ordered_at: '2026-12-28T12:00:00.000Z',
      created_at: '2026-12-28T12:00:00.000Z',
      updated_at: '2026-12-28T12:00:00.000Z',
    },
  ],
  orderItems: [
    {
      id: 'oi-1',
      org_id: ORG.id,
      order_id: 'ord-1',
      inventory_item_id: 'inv-1',
      sku: 'PKM-OBF-125',
      title: 'Charizard ex',
      quantity: 2,
      unit_price: 10,
      created_at: '2026-12-28T12:00:00.000Z',
    },
  ],
  activityLog: [],
  platformFeeConfigs: [],
  repricingRules: [],
  repricingProposals: [],
  siftRuleSets: [],
  siftBins: [],
  siftRules: [],
  scanSessions: [
    {
      id: 'sess-12345678',
      org_id: ORG.id,
      created_by: null,
      name: 'Morning Batch',
      mode: 'scan',
      rule_set_id: null,
      mobile_token_hash: null,
      mobile_token_expires_at: null,
      is_active: false,
      status: 'closed',
      total_scanned: 1,
      created_at: '2026-12-28T09:00:00.000Z',
      updated_at: '2026-12-28T09:00:00.000Z',
    },
  ],
  scanItems: [
    {
      id: 'scan-1',
      org_id: ORG.id,
      session_id: 'sess-12345678',
      inventory_item_id: null,
      assigned_bin_id: null,
      category: 'Pokémon',
      title: 'Pikachu ex',
      set_name: 'Surging Sparks',
      card_number: '057/191',
      condition: 'Near Mint',
      confidence: 0.96,
      estimated_price: 45,
      status: 'confirmed',
      raw_ai_payload: {finish: 'Holo'},
      image_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD',
      created_at: '2026-12-28T09:05:00.000Z',
      updated_at: '2026-12-28T09:05:00.000Z',
    },
  ],
  listingTemplates: [],
  syncQueue: [],
  sorterDevices: [],
  buylistPayoutRules: [],
  buylistSessions: [],
  buylistItems: [],
  customCategories: [],
};

describe('CSV Hub', () => {
  it('auto-detects TCGInventory, TCGSales, Mana Pool, TCGplayer, ManaBox, Collectr, Moxfield, and DeckLedger presets', () => {
    expect(
      detectCsvImportPreset([
        'Card Name',
        'Set Code',
        'Collector #',
        'Condition',
        'Finish',
        'Qty',
        'Unit Cost',
        'Market Value',
      ]),
    ).toBe('tcginventory');

    expect(
      detectCsvImportPreset([
        'Order #',
        'Marketplace',
        'Sale Date',
        'Buyer',
        'Item Title',
        'Qty',
        'Sale Price',
      ]),
    ).toBe('tcgsales');

    expect(
      detectCsvImportPreset([
        'TCGplayer Id',
        'Product Name',
        'Set Name',
        'Number',
        'Add to Quantity',
      ]),
    ).toBe('tcgplayer');

    expect(
      detectCsvImportPreset([
        'Name',
        'Set code',
        'Collector number',
        'Purchase price',
        'Quantity',
      ]),
    ).toBe('manabox');

    expect(
      detectCsvImportPreset([
        'Product Name',
        'Set',
        'Card Number',
        'Variance',
        'Quantity',
      ]),
    ).toBe('collectr');

    expect(
      detectCsvImportPreset([
        'Count',
        'Name',
        'Edition',
        'Collector Number',
        'Foil',
      ]),
    ).toBe('moxfield');

    expect(
      detectCsvImportPreset([
        'Order ID',
        'Channel/Marketplace',
        'Order Date',
        'Buyer/Ref',
        'Item Title',
        'Gross Price',
        'Net Profit',
      ]),
    ).toBe('deckledger_sales');

    expect(
      detectCsvImportPreset([
        'Location Name',
        'Type',
        'Parent/Group',
        'Slot Label',
        'Capacity',
      ]),
    ).toBe('deckledger_locations');
  });

  it('normalizes condition, finish, and language aliases canonically', () => {
    expect(normalizeConditionValue('NM')).toBe('Near Mint');
    expect(normalizeConditionValue('ex')).toBe('Lightly Played');
    expect(normalizeConditionValue('moderately played')).toBe('Moderately Played');
    expect(normalizeConditionValue('dmg')).toBe('Damaged');

    expect(normalizeFinishValue('true')).toBe('Foil');
    expect(normalizeFinishValue('nonfoil')).toBe('Normal');
    expect(normalizeFinishValue('reverse_holo')).toBe('Reverse Holo');
    expect(normalizeFinishValue('foil etched')).toBe('Etched');

    expect(normalizeLanguageValue('ja')).toBe('Japanese');
    expect(normalizeLanguageValue('en')).toBe('English');
  });

  it('escapes CSV formula-injection characters (=, +, -, @) and omits base64 scan images', async () => {
    expect(sanitizeCsvExportCell('=1+1')).toBe("'=1+1");
    expect(sanitizeCsvExportCell('+cmd')).toBe("'+cmd");
    expect(sanitizeCsvExportCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvExportCell('@SUM(A1)')).toBe("'@SUM(A1)");

    const invExport = await runCsvExport({
      dataset: 'inventory',
      filters: {includeBom: false},
      workspace: BASE_WORKSPACE,
      mode: 'demo',
    });
    expect(invExport.csvText).toContain("'=HYPERLINK");
    expect(invExport.csvText).toContain("'+SUM(1,1)");

    const scanExport = await runCsvExport({
      dataset: 'scans',
      filters: {includeBom: false},
      workspace: BASE_WORKSPACE,
      mode: 'demo',
    });
    expect(scanExport.csvText).not.toContain('data:image/jpeg');
    expect(scanExport.csvText).toContain('Pikachu ex');

    const shopifyCsv = buildShopifyProductsCsv(BASE_WORKSPACE.inventoryItems);
    expect(shopifyCsv).toContain("'=HYPERLINK");
  });

  it('handles duplicate merge vs separate row creation for inventory imports', () => {
    const parsed = parseRawCsvTable(
      'Title,Game,Set Name,Collector Number,Finish,Condition,Language,Quantity,Location\n' +
        'Charizard ex,Pokémon,Obsidian Flames,125/197,Holo,Near Mint,English,3,Singles Cabinet A',
    );
    const rows = mapAndValidateCsvRows({
      headers: parsed.headers,
      rows: parsed.rows,
      mapping: {
        title: 'Title',
        game: 'Game',
        set_name: 'Set Name',
        collector_number: 'Collector Number',
        finish: 'Finish',
        condition: 'Condition',
        language: 'Language',
        quantity: 'Quantity',
        location_name: 'Location',
      },
      defaults: {
        game: 'Pokémon',
        condition: 'Near Mint',
        language: 'English',
        finish: 'Normal',
        currency: 'USD',
        defaultLocationId: 'loc-a',
      },
    });

    const mergePlan = planInventoryImportBatch({
      orgId: ORG.id,
      rows,
      existingItems: BASE_WORKSPACE.inventoryItems,
      locations: BASE_WORKSPACE.storageLocations,
      defaultLocationId: 'loc-a',
      duplicateMode: 'merge',
      organization: ORG,
    });
    expect(mergePlan.mergedCount).toBe(1);
    expect(mergePlan.addedCount).toBe(0);
    expect(mergePlan.updates[0]?.quantity).toBe(5);

    const separatePlan = planInventoryImportBatch({
      orgId: ORG.id,
      rows,
      existingItems: BASE_WORKSPACE.inventoryItems,
      locations: BASE_WORKSPACE.storageLocations,
      defaultLocationId: 'loc-a',
      duplicateMode: 'separate',
      organization: ORG,
    });
    expect(separatePlan.addedCount).toBe(1);
    expect(separatePlan.mergedCount).toBe(0);
  });

  it('validates invalid sales and locations rows and builds problem-row CSV', () => {
    const salesParsed = parseRawCsvTable(
      'Order ID,Order Date,Item Title,Qty,Gross Price\n' +
        'ORD-1,2026-12-20,Pikachu,1,12.50\n' +
        ',bad-date,,0,-5',
    );
    const salesMap = buildSalesColumnMapping(salesParsed.headers);
    const salesValidated = mapAndValidateSalesCsvRows({
      headers: salesParsed.headers,
      rows: salesParsed.rows,
      mapping: salesMap,
      defaultCurrency: 'USD',
    });
    expect(salesValidated[0]?.validationStatus).toBe('valid');
    expect(salesValidated[1]?.validationStatus).toBe('invalid');
    expect(salesValidated[1]?.validationErrors.length).toBeGreaterThanOrEqual(3);

    const locParsed = parseRawCsvTable(
      'Location Name,Slot Label,Capacity\n' + 'Cabinet B,CBB,250\n' + ',BAD,-10',
    );
    const locMap = buildLocationsColumnMapping(locParsed.headers);
    const locValidated = mapAndValidateLocationsCsvRows({
      headers: locParsed.headers,
      rows: locParsed.rows,
      mapping: locMap,
    });
    expect(locValidated[0]?.validationStatus).toBe('valid');
    expect(locValidated[1]?.validationStatus).toBe('invalid');

    const problemCsv = buildGenericProblemRowsCsv([
      {
        rowNumber: 3,
        status: 'Invalid',
        reason: 'Missing Order ID',
        summary: '=BAD()',
      },
    ]);
    expect(problemCsv).toContain('Missing Order ID');
    expect(problemCsv).toContain("'=BAD()");
  });

  it('generates blank and sample templates for all 15 templates including TCGInventory, TCGSales, and Mana Pool', () => {
    expect(CSV_TEMPLATES.length).toBe(15);
    for (const tpl of CSV_TEMPLATES) {
      const blank = buildTemplateCsv(tpl, {includeSample: false, includeBom: false});
      const sample = buildTemplateCsv(tpl, {includeSample: true, includeBom: false});
      expect(blank.split('\r\n').length).toBe(1);
      expect(sample.split('\r\n').length).toBeGreaterThanOrEqual(3);
    }
  });

  it('auto-detects and normalizes Mana Pool Native and Mana Pool ManaBox formats', () => {
    // 1. Mana Pool Native
    const nativeTpl = CSV_TEMPLATES.find((t) => t.id === 'manapool_native')!;
    const nativeCsv = buildTemplateCsv(nativeTpl, {includeSample: true, includeBom: true});
    const nativeParsed = parseRawCsvTable(nativeCsv);
    expect(detectCsvImportPreset(nativeParsed.headers)).toBe('manapool_native');

    const nativeMapping = buildInitialColumnMapping(nativeParsed.headers, 'manapool_native');
    const nativeRows = mapAndValidateCsvRows({
      headers: nativeParsed.headers,
      rows: nativeParsed.rows,
      mapping: nativeMapping,
      defaults: {
        game: 'Magic: The Gathering',
        condition: 'Near Mint',
        language: 'English',
        finish: 'Normal',
        currency: 'USD',
        defaultLocationId: 'loc-a',
      },
      preset: 'manapool_native',
    });
    expect(nativeRows).toHaveLength(2);
    // My Store Price overrides TCG Marketplace Price (74.99 overrides 78.50)
    expect(nativeRows[0]?.list_price).toBe(74.99);
    expect(nativeRows[0]?.tcgplayer_id).toBe('498212');
    // Mana Pool etched -> Etched Foil
    expect(nativeRows[1]?.finish).toBe('Etched Foil');

    // 2. Mana Pool ManaBox Format
    const manaboxTpl = CSV_TEMPLATES.find((t) => t.id === 'manapool_manabox')!;
    const manaboxCsv = buildTemplateCsv(manaboxTpl, {includeSample: true, includeBom: true});
    const manaboxParsed = parseRawCsvTable(manaboxCsv);
    expect(detectCsvImportPreset(manaboxParsed.headers)).toBe('manapool_manabox');

    const manaboxMapping = buildInitialColumnMapping(manaboxParsed.headers, 'manapool_manabox');
    const manaboxRows = mapAndValidateCsvRows({
      headers: manaboxParsed.headers,
      rows: manaboxParsed.rows,
      mapping: manaboxMapping,
      defaults: {
        game: 'Magic: The Gathering',
        condition: 'Near Mint',
        language: 'English',
        finish: 'Normal',
        currency: 'USD',
        defaultLocationId: 'loc-a',
      },
      preset: 'manapool_manabox',
    });
    expect(manaboxRows).toHaveLength(2);
    // mint -> Near Mint, near_mint -> Lightly Played
    expect(manaboxRows[0]?.condition).toBe('Near Mint');
    expect(manaboxRows[1]?.condition).toBe('Lightly Played');
    expect(manaboxRows[0]?.list_price).toBe(44.5);
    expect(manaboxRows[0]?.notes).toContain('ManaBox:78901');
    expect(manaboxRows[0]?.notes).toContain('Scryfall:f7a2c8a2-3f9b-4c6e-9d1a-1234567890ab');

    // 3. Condition mapping helpers & Mana Pool exports
    expect(mapManaBoxConditionForManaPool('mint')).toBe('Near Mint');
    expect(mapManaBoxConditionForManaPool('near_mint')).toBe('Lightly Played');
    expect(mapManaBoxConditionForManaPool('excellent')).toBe('Moderately Played');
    expect(mapManaBoxConditionForManaPool('light_played')).toBe('Heavily Played');
    expect(mapManaBoxConditionForManaPool('poor')).toBe('Damaged');
    expect(mapDeckLedgerConditionToManaPoolManaBox('Near Mint')).toBe('mint');
    expect(mapDeckLedgerConditionToManaPoolManaBox('Lightly Played')).toBe('near_mint');

    const nativeExport = buildManaPoolNativeCsv(BASE_WORKSPACE.inventoryItems);
    expect(nativeExport).toContain('TCGPlayer Id,Total Quantity,TCG Marketplace Price,My Store Price');
    expect(nativeExport).toContain("'=HYPERLINK");

    const manaboxExport = buildManaPoolManaBoxCsv(BASE_WORKSPACE.inventoryItems);
    expect(manaboxExport).toContain('Purchase price currency');
    expect(manaboxExport).toContain(',mint,');
  });

  it('supports semicolon/tab delimiters, European comma decimals, and async worker fallback', async () => {
    const semiCsv = 'Title;Quantity;Market Price\nSol Ring;2;"12,50"\nArcane Signet;4;"3,25"';
    expect(detectCsvDelimiter(semiCsv)).toBe(';');

    const parsed = await parseCsvAsync(semiCsv);
    expect(parsed.detectedDelimiter).toBe(';');
    expect(parsed.detectedDecimalSeparator).toBe(',');
    expect(parsed.rows).toHaveLength(2);

    const validated = mapAndValidateCsvRows({
      headers: parsed.headers,
      rows: parsed.rows,
      mapping: {title: 'Title', quantity: 'Quantity', market_price: 'Market Price'},
      defaults: {
        game: 'Magic: The Gathering',
        condition: 'Near Mint',
        language: 'English',
        finish: 'Normal',
        currency: 'EUR',
        defaultLocationId: 'loc-a',
      },
      decimalSeparator: parsed.detectedDecimalSeparator,
    });
    expect(validated[0]?.market_price).toBe(12.5);
    expect(validated[1]?.market_price).toBe(3.25);

    const tabCsv = 'Title\tQuantity\nLightning Bolt\t4';
    expect(detectCsvDelimiter(tabCsv)).toBe('\t');
  });

  it('supports deckledger_id round-tripping, explicit quantity modes, diff preview, and rollback snapshots', async () => {
    const exported = await runCsvExport({
      dataset: 'inventory',
      filters: {includeBom: false},
      workspace: BASE_WORKSPACE,
      mode: 'demo',
    });
    expect(exported.csvText.split('\r\n')[0]).toContain('deckledger_id');
    expect(exported.csvText).toContain('inv-1');

    // Re-import with edited title & exact quantity mode via deckledger_id
    const reimportRows = mapAndValidateCsvRows({
      headers: ['deckledger_id', 'Title', 'Quantity', 'Market Price'],
      rows: [['inv-1', 'Charizard ex (Fixed Name)', '7', '15.00']],
      mapping: {
        deckledger_id: 'deckledger_id',
        title: 'Title',
        quantity: 'Quantity',
        market_price: 'Market Price',
      },
      defaults: {
        game: 'Pokémon',
        condition: 'Near Mint',
        language: 'English',
        finish: 'Normal',
        currency: 'USD',
        defaultLocationId: 'loc-a',
      },
    });

    const exactPlan = planInventoryImportBatch({
      orgId: ORG.id,
      rows: reimportRows,
      existingItems: BASE_WORKSPACE.inventoryItems,
      locations: BASE_WORKSPACE.storageLocations,
      defaultLocationId: 'loc-a',
      duplicateMode: 'merge',
      quantityMode: 'exact',
      organization: ORG,
    });
    expect(exactPlan.updates).toHaveLength(1);
    expect(exactPlan.updates[0]?.id).toBe('inv-1');
    expect(exactPlan.updates[0]?.title).toBe('Charizard ex (Fixed Name)');
    expect(exactPlan.updates[0]?.quantity).toBe(7);
    expect(exactPlan.previousSnapshots[0]?.quantity).toBe(2);

    const diff = computeInventoryImportDiffSummary({
      inserts: exactPlan.inserts,
      updates: exactPlan.updates,
      existingItems: BASE_WORKSPACE.inventoryItems,
    });
    expect(diff.updatedQuantityCount).toBe(1);
    expect(diff.priceChangedCount).toBe(1);
    expect(diff.netValueDelta).toBeGreaterThan(0);

    // Full Inventory Sync zeros out unlisted items
    const fullSyncPlan = planInventoryImportBatch({
      orgId: ORG.id,
      rows: [],
      existingItems: BASE_WORKSPACE.inventoryItems,
      locations: BASE_WORKSPACE.storageLocations,
      defaultLocationId: 'loc-a',
      duplicateMode: 'merge',
      quantityMode: 'full_sync',
      organization: ORG,
    });
    expect(fullSyncPlan.zeroedCount).toBe(1);
    expect(fullSyncPlan.updates[0]?.quantity).toBe(0);
    expect(fullSyncPlan.updates[0]?.status).toBe('sold_out');
  });

  it('detects ambiguous slash dates in Sales CSVs and parses MM/DD/YYYY vs DD/MM/YYYY', () => {
    const headers = ['Order #', 'Order Date', 'Product Name', 'Quantity', 'Item Price'];
    const rows = [['ORD-1', '03/04/2026', 'Sol Ring', '1', '2.50']];
    const mapping = buildSalesColumnMapping(headers);
    const ambiguous = detectAmbiguousSalesDates({headers, rows, mapping});
    expect(ambiguous).toEqual(['03/04/2026']);

    const usDate = parseSalesOrderDate('03/04/2026', 'MM/DD/YYYY');
    const euDate = parseSalesOrderDate('03/04/2026', 'DD/MM/YYYY');
    expect(usDate?.toISOString().slice(0, 10)).toBe('2026-03-04');
    expect(euDate?.toISOString().slice(0, 10)).toBe('2026-04-03');
  });

  it('auto-detects and normalizes exact TCGInventory.csv rows with condition/finish split, CAD FX, and https-only Photo URL', () => {
    const tcgInventoryTpl = CSV_TEMPLATES.find((t) => t.id === 'tcginventory')!;
    const sampleCsv = buildTemplateCsv(tcgInventoryTpl, {includeSample: true, includeBom: true});
    const parsed = parseRawCsvTable(sampleCsv);

    expect(detectCsvImportPreset(parsed.headers)).toBe('tcginventory');

    const mapping = buildInitialColumnMapping(parsed.headers, 'tcginventory');
    const cadOrg: Organization = {...ORG, currency: 'CAD', base_currency: 'CAD'};
    const rows = mapAndValidateCsvRows({
      headers: parsed.headers,
      rows: parsed.rows,
      mapping,
      defaults: {
        game: 'Magic: The Gathering',
        condition: 'Near Mint',
        language: 'English',
        finish: 'Normal',
        currency: 'USD',
        defaultLocationId: 'loc-a',
      },
    });

    expect(rows).toHaveLength(3);
    expect(rows[0]?.tcgplayer_id).toBe('284123');
    expect(rows[0]?.game).toBe('Pokémon');
    expect(rows[0]?.collector_number).toBe('189/191');
    expect(rows[1]?.game).toBe('Magic: The Gathering');
    expect(rows[1]?.condition).toBe('Near Mint');
    expect(rows[1]?.finish).toBe('Foil');
    expect(rows[2]?.collector_number).toBe('OP08-043');

    const plan = planInventoryImportBatch({
      orgId: cadOrg.id,
      rows,
      existingItems: [],
      locations: BASE_WORKSPACE.storageLocations,
      defaultLocationId: 'loc-a',
      duplicateMode: 'separate',
      organization: cadOrg,
    });
    // Phlage TCG Market Price is $24.50 USD -> converted to CAD (> 24.50)
    expect(plan.inserts[1]?.market_price).toBeGreaterThan(24.5);
    expect(plan.inserts[1]?.tcgplayer_id).toBe('519842');

    expect(splitConditionAndFinish('Near Mint Foil')).toEqual({
      condition: 'Near Mint',
      finish: 'Foil',
    });
    expect(splitConditionAndFinish('Lightly Played Reverse Holo')).toEqual({
      condition: 'Lightly Played',
      finish: 'Reverse Holo',
    });
    expect(sanitizeHttpsImageUrl('https://cdn.example.com/card.jpg')).toBe(
      'https://cdn.example.com/card.jpg',
    );
    expect(sanitizeHttpsImageUrl('data:image/png;base64,AAAA')).toBeNull();
  });

  it('auto-detects and normalizes exact TCGSales.csv rows including multi-row orders, dates, and statuses', () => {
    const tcgSalesTpl = CSV_TEMPLATES.find((t) => t.id === 'tcgsales')!;
    const sampleCsv = buildTemplateCsv(tcgSalesTpl, {includeSample: true, includeBom: true});
    const parsed = parseRawCsvTable(sampleCsv);

    expect(detectCsvImportPreset(parsed.headers)).toBe('tcgsales');
    const mapping = buildSalesColumnMapping(parsed.headers);
    const validated = mapAndValidateSalesCsvRows({
      headers: parsed.headers,
      rows: parsed.rows,
      mapping,
      defaultCurrency: 'USD',
    });

    expect(validated).toHaveLength(3);
    expect(validated.every((r) => r.validationStatus === 'valid')).toBe(true);
    expect(validated[0]?.external_order_id).toBe('TCG-2026-8801');
    expect(validated[0]?.weight_oz).toBe(0.4);
    expect(validated[1]?.condition).toBe('Near Mint');
    expect(validated[1]?.finish).toBe('Foil');
    expect(validated[1]?.external_sku).toBe('519842');
  });

  it('uses keyset pagination without duplicates and excludes image_url from explicit CSV column lists', async () => {
    const pages = [
      [
        {id: 'id-5', created_at: '2026-12-29T10:00:00.000Z'},
        {id: 'id-4', created_at: '2026-12-29T09:00:00.000Z'},
      ],
      [
        {id: 'id-4', created_at: '2026-12-29T09:00:00.000Z'},
        {id: 'id-3', created_at: '2026-12-29T08:00:00.000Z'},
      ],
      [{id: 'id-2', created_at: '2026-12-29T07:00:00.000Z'}],
    ];
    const cursorsSeen: Array<{createdAt?: string; id: string} | null> = [];
    let pageIdx = 0;

    const result = await fetchKeysetPaginated(async (cursor, limit) => {
      cursorsSeen.push(cursor);
      expect(limit).toBe(2);
      const data = pages[pageIdx] ?? [];
      pageIdx += 1;
      return {data, error: null};
    }, 2);

    expect(cursorsSeen).toEqual([
      null,
      {createdAt: '2026-12-29T09:00:00.000Z', id: 'id-4'},
      {createdAt: '2026-12-29T08:00:00.000Z', id: 'id-3'},
    ]);
    expect(result.map((r) => r.id)).toEqual(['id-5', 'id-4', 'id-3', 'id-2']);

    for (const cols of [CSV_INVENTORY_COLUMNS, CSV_SCAN_ITEMS_COLUMNS, CSV_ORDERS_COLUMNS]) {
      expect(cols).not.toContain('image_url');
      expect(cols).not.toContain('*');
    }
  });
});

import type {DeckLedgerImportField, MappedCsvImportRow} from '@/src/lib/inventory/csvImporter';
import {convertAmount, type OrgCurrencyContext} from '@/src/lib/currency';
import {calculateListingPrice} from '@/src/lib/pricing/calculateListingPrice';
import type {
  InventoryItem,
  MarketplacePlatform,
  PlatformFeeConfig,
  RepricingRule,
} from '@/src/types/domain';
import {
  buildImportLocation,
  normalizeConditionAndFinish,
  normalizeFinish,
  normalizeGame,
  normalizeImageUrl,
  parseMoney,
  parseQuantity,
} from '@/src/lib/csv/importNormalizers';

export type ImportConflictMode = 'add_new' | 'merge_qty' | 'update_by_sku';

export interface NormalizedCompetitorRow {
  rowNumber: number;
  title: string;
  quantity: number;
  game: string;
  set_name: string;
  card_number: string;
  condition: string;
  finish: string;
  rarity: string;
  language: string;
  sku: string | null;
  grade: string | null;
  list_price: number | null;
  market_price: number | null;
  purchase_cost: number | null;
  location_name: string | null;
  location_slot: string | null;
  pick_sequence: number | null;
  image_url: string | null;
  tcgplayer_id: string | null;
  notes: string;
  validationStatus: 'valid' | 'invalid';
  validationErrors: string[];
  warnings: string[];
  rawRow: Record<string, unknown>;
}

export interface ExistingImportItem {
  id: string;
  sku?: string | null;
  category?: string | null;
  set_name?: string | null;
  card_number?: string | null;
  condition?: string | null;
  finish?: string | null;
  grade_value?: string | null;
  quantity?: number;
  list_price?: number;
  purchase_cost?: number;
  location_id?: string | null;
  location_slot?: string | null;
}

function readCell(record: Record<string, unknown>, mapping: Partial<Record<DeckLedgerImportField, string>>, field: DeckLedgerImportField): string {
  const key = mapping[field];
  if (!key) return '';
  const value = record[key];
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

export interface ImportRecordDefaults {
  game?: string;
  condition?: string;
  language?: string;
  finish?: string;
  locationName?: string | null;
}

export function normalizeImportRecord(
  record: Record<string, unknown>,
  mapping: Partial<Record<DeckLedgerImportField, string>>,
  defaults: ImportRecordDefaults = {},
  rowNumber = 2,
): NormalizedCompetitorRow {
  const errors: string[] = [];
  const warnings: string[] = [];

  const title = readCell(record, mapping, 'title');
  if (!title) errors.push('Missing card title');

  const qtyRaw = readCell(record, mapping, 'quantity');
  const qty = parseQuantity(qtyRaw);
  if (qty.warning) {
    if (qty.quantity < 1) errors.push(qty.warning);
    else warnings.push(qty.warning);
  }
  if (qtyRaw && qty.quantity < 1) {
    if (!errors.includes(qty.warning ?? 'Invalid quantity')) errors.push(qty.warning ?? 'Invalid quantity');
  }

  const rawCondition = readCell(record, mapping, 'condition') || defaults.condition || '';
  const rawFinish = readCell(record, mapping, 'finish') || defaults.finish || '';
  const parsedCondition = normalizeConditionAndFinish(rawCondition, rawFinish);
  const finish = parsedCondition.inferredFinish
    ? parsedCondition.inferredFinish
    : normalizeFinish(rawFinish);

  const costRaw = readCell(record, mapping, 'purchase_cost');
  const purchaseCost = parseMoney(costRaw);
  if (costRaw && purchaseCost === null) {
    errors.push('Purchase cost must be a non-negative number');
  }
  const marketRaw = readCell(record, mapping, 'market_price');
  const marketPrice = parseMoney(marketRaw);
  if (marketRaw && marketPrice === null) {
    errors.push('Market price must be a non-negative number');
  }
  const listRaw = readCell(record, mapping, 'list_price') || readCell(record, mapping, 'store_price');
  const listPrice = parseMoney(listRaw);
  if (listRaw && listPrice === null) {
    errors.push('List price must be a non-negative number');
  }

  const locationValue = readCell(record, mapping, 'location_name');
  const slotValue = readCell(record, mapping, 'location_slot');
  const locationIsBatch = /batch/i.test(mapping.location_name ?? '');
  const location = buildImportLocation(
    locationIsBatch
      ? {batch: locationValue, position: slotValue}
      : {location: locationValue, remarks: locationValue, binIndex: slotValue},
  );
  const locationName = location.locationName ?? defaults.locationName ?? null;

  const rawGame = readCell(record, mapping, 'game');

  return {
    rowNumber,
    title,
    quantity: qty.quantity,
    game: normalizeGame(rawGame, defaults.game ?? 'Magic: The Gathering'),
    set_name: readCell(record, mapping, 'set_name'),
    card_number: readCell(record, mapping, 'collector_number'),
    condition: parsedCondition.condition,
    finish,
    rarity: readCell(record, mapping, 'rarity'),
    language: readCell(record, mapping, 'language') || defaults.language || 'English',
    sku: readCell(record, mapping, 'sku') || null,
    grade: readCell(record, mapping, 'grade') || null,
    list_price: listPrice,
    market_price: marketPrice,
    purchase_cost: purchaseCost,
    location_name: locationName,
    location_slot: location.locationSlot,
    pick_sequence: location.pickSequence,
    image_url: normalizeImageUrl(readCell(record, mapping, 'image_url')),
    tcgplayer_id: readCell(record, mapping, 'tcgplayer_id') || null,
    notes: readCell(record, mapping, 'notes'),
    validationStatus: errors.length > 0 ? 'invalid' : 'valid',
    validationErrors: errors,
    warnings,
    rawRow: record,
  };
}

export function isolateImportRecords(
  records: Array<Record<string, unknown>>,
  mapping: Partial<Record<DeckLedgerImportField, string>>,
  defaults: ImportRecordDefaults = {},
): {valid: NormalizedCompetitorRow[]; invalid: NormalizedCompetitorRow[]} {
  const valid: NormalizedCompetitorRow[] = [];
  const invalid: NormalizedCompetitorRow[] = [];
  records.forEach((record, index) => {
    try {
      const row = normalizeImportRecord(record, mapping, defaults, index + 2);
      if (row.validationStatus === 'valid') valid.push(row);
      else invalid.push(row);
    } catch (err) {
      invalid.push({
        rowNumber: index + 2,
        title: '',
        quantity: 0,
        game: defaults.game ?? 'Magic: The Gathering',
        set_name: '',
        card_number: '',
        condition: 'NM',
        finish: 'normal',
        rarity: '',
        language: 'English',
        sku: null,
        grade: null,
        list_price: null,
        market_price: null,
        purchase_cost: null,
        location_name: null,
        location_slot: null,
        pick_sequence: null,
        image_url: null,
        tcgplayer_id: null,
        notes: '',
        validationStatus: 'invalid',
        validationErrors: [err instanceof Error ? err.message : 'Malformed row'],
        warnings: [],
        rawRow: record,
      });
    }
  });
  return {valid, invalid};
}

function fallbackDuplicateKey(row: {
  game?: string | null;
  set_name?: string | null;
  card_number?: string | null;
  condition?: string | null;
  finish?: string | null;
  grade?: string | null;
}): string {
  const norm = (value?: string | null) => (value ?? '').trim().toLowerCase();
  return [
    norm(row.game),
    norm(row.set_name),
    norm(row.card_number),
    norm(row.condition),
    norm(row.finish || 'normal'),
    norm(row.grade),
  ].join('|');
}

export interface ConflictPlan {
  inserts: NormalizedCompetitorRow[];
  updates: Array<{existingId: string; patch: Partial<NormalizedCompetitorRow>; quantity: number}>;
  addedCount: number;
  matchedCount: number;
}

export type ImportPricingOption = 'csv' | 'market' | 'rule';

export interface ApplyImportPricingParams {
  mode: ImportPricingOption;
  selectedRuleId?: string | null;
  rules: RepricingRule[];
  feeConfigs: PlatformFeeConfig[];
  platform?: MarketplacePlatform | null;
  currencyCtx: OrgCurrencyContext;
}

export function applyImportPricingOptions(
  rows: MappedCsvImportRow[],
  params: ApplyImportPricingParams,
): MappedCsvImportRow[] {
  if (params.mode === 'csv') return rows;
  const activeRules = params.rules.filter((rule) => rule.is_active !== false);
  const selectedRule = params.selectedRuleId
    ? activeRules.find((rule) => rule.id === params.selectedRuleId) ?? null
    : null;
  const rulesForCalc =
    params.mode === 'rule'
      ? selectedRule
        ? [selectedRule]
        : activeRules
      : [];
  const platformFromRule = (rule: RepricingRule | null | undefined): MarketplacePlatform | null => {
    if (!rule) return null;
    if (rule.platform) return rule.platform;
    const listed = (rule.platforms ?? []).find(
      (p): p is MarketplacePlatform => p !== 'manual',
    );
    return listed ?? null;
  };
  const platform: MarketplacePlatform =
    params.platform ??
    platformFromRule(selectedRule) ??
    platformFromRule(activeRules[0]) ??
    'ebay';

  return rows.map((row) => {
    if (row.validationStatus === 'invalid') return row;
    if (row.list_price !== null && row.list_price > 0) return row;

    const marketInBase =
      row.market_price !== null
        ? row.market_price
        : row.market_price_usd !== null
          ? convertAmount(
              row.market_price_usd,
              'USD',
              params.currencyCtx.baseCurrency,
              params.currencyCtx.fxRates,
              params.currencyCtx.fxBufferPct,
            )
          : null;

    if (params.mode === 'market') {
      return marketInBase !== null && marketInBase > 0
        ? {...row, list_price: Number(marketInBase.toFixed(2))}
        : row;
    }

    const syntheticItem = {
      id: `csv-row-${row.rowNumber}`,
      org_id: '',
      sku: row.sku,
      category: row.game,
      title: row.title,
      card_name: row.title,
      set_name: row.set_name,
      set_code: row.set_code,
      card_number: row.collector_number,
      collector_number: row.collector_number,
      rarity: row.rarity,
      condition: row.condition,
      finish: row.finish,
      language: row.language,
      quantity: row.quantity,
      is_bulk: false,
      cost_basis: row.purchase_cost,
      purchase_cost: row.purchase_cost,
      market_price: marketInBase,
      market_price_usd: row.market_price_usd,
      list_price: 0,
      status: 'in_stock',
      notes: row.notes,
      created_at: '',
      updated_at: '',
    } as unknown as InventoryItem;

    const calc = calculateListingPrice({
      item: syntheticItem,
      platform,
      rules: rulesForCalc,
      feeConfigs: params.feeConfigs,
      currencyCtx: params.currencyCtx,
      targetCurrency: params.currencyCtx.baseCurrency,
    });
    const resolved =
      calc.price !== null && Number.isFinite(calc.price) && calc.price > 0
        ? calc.price
        : marketInBase;
    return resolved !== null && resolved > 0
      ? {...row, list_price: Number(resolved.toFixed(2))}
      : row;
  });
}

export function resolveImportConflicts(
  rows: NormalizedCompetitorRow[],
  existingItems: ExistingImportItem[],
  mode: ImportConflictMode,
): ConflictPlan {
  const inserts: NormalizedCompetitorRow[] = [];
  const updates: ConflictPlan['updates'] = [];
  const bySku = new Map<string, ExistingImportItem>();
  const byFallback = new Map<string, ExistingImportItem>();

  for (const item of existingItems) {
    if (item.sku?.trim()) bySku.set(item.sku.trim().toLowerCase(), item);
    byFallback.set(
      fallbackDuplicateKey({
        game: item.category,
        set_name: item.set_name,
        card_number: item.card_number,
        condition: item.condition,
        finish: item.finish,
        grade: item.grade_value,
      }),
      item,
    );
  }

  const pendingBySku = new Map<string, NormalizedCompetitorRow>();
  const pendingByFallback = new Map<string, NormalizedCompetitorRow>();
  let matchedCount = 0;

  for (const row of rows) {
    if (row.validationStatus !== 'valid') continue;
    const skuKey = row.sku?.trim().toLowerCase() ?? '';
    const fallbackKey = fallbackDuplicateKey(row);

    if (mode === 'add_new') {
      inserts.push(row);
      continue;
    }

    const existing =
      (skuKey ? bySku.get(skuKey) : undefined) ??
      (mode === 'merge_qty' ? byFallback.get(fallbackKey) : undefined);

    if (existing) {
      const quantity =
        mode === 'merge_qty'
          ? (existing.quantity ?? 0) + row.quantity
          : row.quantity;
      updates.push({
        existingId: existing.id,
        quantity,
        patch: {
          quantity,
          ...(row.list_price !== null ? {list_price: row.list_price} : {}),
          ...(row.market_price !== null ? {market_price: row.market_price} : {}),
          ...(row.purchase_cost !== null ? {purchase_cost: row.purchase_cost} : {}),
          ...(row.location_name ? {location_name: row.location_name} : {}),
          ...(row.location_slot ? {location_slot: row.location_slot} : {}),
          ...(row.image_url ? {image_url: row.image_url} : {}),
        },
      });
      matchedCount += 1;
      continue;
    }

    if (mode === 'merge_qty') {
      const pending = (skuKey ? pendingBySku.get(skuKey) : undefined) ?? pendingByFallback.get(fallbackKey);
      if (pending) {
        pending.quantity += row.quantity;
        matchedCount += 1;
        continue;
      }
    }

    inserts.push(row);
    if (skuKey) pendingBySku.set(skuKey, row);
    pendingByFallback.set(fallbackKey, row);
  }

  return {inserts, updates, addedCount: inserts.length, matchedCount};
}

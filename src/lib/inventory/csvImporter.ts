import {convertAmount, getOrgCurrencyContext} from '@/src/lib/currency';
import {normalizeLanguage} from '@/src/lib/scanning/language';
import type {
  InventoryItem,
  Organization,
  StorageLocation,
  SupportedCurrency,
} from '@/src/types/domain';

export type CsvImportPresetId =
  | 'tcginventory'
  | 'tcgsales'
  | 'manapool_native'
  | 'manapool_manabox'
  | 'tcgplayer'
  | 'manabox'
  | 'collectr'
  | 'moxfield'
  | 'deckledger'
  | 'deckledger_sales'
  | 'deckledger_locations'
  | 'custom';

export type CsvImportDataset = 'inventory' | 'sales' | 'locations';

export type DeckLedgerImportField =
  | 'title'
  | 'quantity'
  | 'game'
  | 'set_name'
  | 'set_code'
  | 'collector_number'
  | 'rarity'
  | 'finish'
  | 'condition'
  | 'language'
  | 'purchase_cost'
  | 'currency'
  | 'market_price'
  | 'list_price'
  | 'quantity_delta'
  | 'reserved_qty'
  | 'store_price'
  | 'image_url'
  | 'location_name'
  | 'location_slot'
  | 'sku'
  | 'manabox_id'
  | 'scryfall_id'
  | 'notes'
  | 'graded'
  | 'grader'
  | 'grade'
  | 'cert_number'
  | 'tcgplayer_id'
  | 'deckledger_id';

export interface ImportFieldDef {
  key: DeckLedgerImportField;
  label: string;
  required: boolean;
  group: 'core' | 'pricing' | 'storage' | 'grading';
}

export const DECKLEDGER_IMPORT_FIELDS: ImportFieldDef[] = [
  {key: 'title', label: 'Title / Card Name', required: true, group: 'core'},
  {key: 'quantity', label: 'Quantity', required: true, group: 'core'},
  {key: 'game', label: 'Game / Category', required: false, group: 'core'},
  {key: 'set_name', label: 'Set Name', required: false, group: 'core'},
  {key: 'set_code', label: 'Set Code', required: false, group: 'core'},
  {key: 'collector_number', label: 'Collector Number', required: false, group: 'core'},
  {key: 'rarity', label: 'Rarity', required: false, group: 'core'},
  {key: 'finish', label: 'Finish / Foil', required: false, group: 'core'},
  {key: 'condition', label: 'Condition', required: false, group: 'core'},
  {key: 'language', label: 'Language', required: false, group: 'core'},
  {key: 'purchase_cost', label: 'Purchase Cost / Unit Cost', required: false, group: 'pricing'},
  {key: 'currency', label: 'Currency', required: false, group: 'pricing'},
  {key: 'market_price', label: 'Market Price', required: false, group: 'pricing'},
  {key: 'list_price', label: 'List / Marketplace Price', required: false, group: 'pricing'},
  {key: 'store_price', label: 'My Store Price', required: false, group: 'pricing'},
  {key: 'quantity_delta', label: 'Add to Quantity (Delta)', required: false, group: 'core'},
  {key: 'reserved_qty', label: 'Reserve Quantity', required: false, group: 'core'},
  {key: 'image_url', label: 'Photo URL (https://)', required: false, group: 'storage'},
  {key: 'location_name', label: 'Location Name', required: false, group: 'storage'},
  {key: 'location_slot', label: 'Location Slot', required: false, group: 'storage'},
  {key: 'sku', label: 'SKU / External ID', required: false, group: 'storage'},
  {key: 'deckledger_id', label: 'DeckLedger ID (Round-Trip)', required: false, group: 'storage'},
  {key: 'tcgplayer_id', label: 'TCGplayer ID', required: false, group: 'storage'},
  {key: 'manabox_id', label: 'ManaBox ID', required: false, group: 'storage'},
  {key: 'scryfall_id', label: 'Scryfall ID', required: false, group: 'storage'},
  {key: 'notes', label: 'Notes', required: false, group: 'storage'},
  {key: 'graded', label: 'Graded', required: false, group: 'grading'},
  {key: 'grader', label: 'Grader', required: false, group: 'grading'},
  {key: 'grade', label: 'Grade', required: false, group: 'grading'},
  {key: 'cert_number', label: 'Cert Number', required: false, group: 'grading'},
];

export const CSV_PRESET_LABELS: Record<CsvImportPresetId, string> = {
  tcginventory: 'TCGInventory',
  tcgsales: 'TCGSales',
  manapool_native: 'Mana Pool (TCGplayer-style)',
  manapool_manabox: 'Mana Pool (ManaBox Format)',
  tcgplayer: 'TCGplayer',
  manabox: 'ManaBox',
  collectr: 'Collectr',
  moxfield: 'Moxfield',
  deckledger: 'DeckLedger Inventory',
  deckledger_sales: 'DeckLedger Sales',
  deckledger_locations: 'DeckLedger Locations',
  custom: 'Custom CSV',
};

export function getPresetDefaultDataset(preset: CsvImportPresetId): CsvImportDataset {
  if (preset === 'tcgsales' || preset === 'deckledger_sales') return 'sales';
  if (preset === 'deckledger_locations') return 'locations';
  return 'inventory';
}

export const MAX_CSV_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_CSV_ROWS = 25000;

export type CsvDelimiter = ',' | ';' | '\t';

export interface ParsedCsvTable {
  headers: string[];
  rows: string[][];
  detectedDelimiter: CsvDelimiter;
  detectedDecimalSeparator: '.' | ',';
  truncated?: boolean;
  totalRowCount?: number;
}

export function decodeCsvBytes(input: Uint8Array | ArrayBuffer): string {
  const view = input instanceof Uint8Array ? input : new Uint8Array(input);
  try {
    return new TextDecoder('utf-8', {fatal: true}).decode(view);
  } catch {
    return new TextDecoder('windows-1252').decode(view);
  }
}

export function detectCsvDelimiter(csvText: string): CsvDelimiter {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const sampleLines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 5);
  if (sampleLines.length === 0) return ',';

  const candidates: CsvDelimiter[] = [',', ';', '\t'];
  let bestDelimiter: CsvDelimiter = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') {
          if (line[i + 1] === '"') i += 1;
          else inQuotes = !inQuotes;
        } else if (!inQuotes && ch === delim) {
          count += 1;
        }
      }
      return count;
    });
    const first = counts[0] ?? 0;
    if (first === 0) continue;
    const consistent = counts.every((c) => c === first);
    const score = first * (consistent ? 10 : 1);
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = delim;
    }
  }
  return bestDelimiter;
}

export function detectCsvDecimalFormat(
  rows: string[][],
  delimiter: CsvDelimiter,
): '.' | ',' {
  let commaDecimals = 0;
  let dotDecimals = 0;
  for (const row of rows.slice(0, 100)) {
    for (const cell of row) {
      const trimmed = cell.trim().replace(/^[$€£CA\s]+/i, '');
      if (/^-?\d+,\d{1,2}$/.test(trimmed)) {
        commaDecimals += 1;
      } else if (/^-?\d+\.\d{1,2}$/.test(trimmed)) {
        dotDecimals += 1;
      }
    }
  }
  if (commaDecimals > dotDecimals && commaDecimals > 0) return ',';
  if (delimiter === ';' && commaDecimals > 0 && dotDecimals === 0) return ',';
  return '.';
}

export function parseRawCsvTable(
  csvText: string,
  options?: {delimiter?: CsvDelimiter},
): ParsedCsvTable {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const delimiter = options?.delimiter ?? detectCsvDelimiter(cleaned);
  const allRows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        allRows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        allRows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((cell) => cell.length > 0)) {
      allRows.push(currentRow);
    }
  }

  if (allRows.length === 0) {
    return {
      headers: [],
      rows: [],
      detectedDelimiter: delimiter,
      detectedDecimalSeparator: '.',
      truncated: false,
      totalRowCount: 0,
    };
  }

  const headers = allRows[0].map((h, idx) => h || `Column ${idx + 1}`);
  const totalRowCount = Math.max(0, allRows.length - 1);
  const truncated = totalRowCount > MAX_CSV_ROWS;
  const rows = allRows.slice(1, MAX_CSV_ROWS + 1);
  const detectedDecimalSeparator = detectCsvDecimalFormat(rows, delimiter);
  return {
    headers,
    rows,
    detectedDelimiter: delimiter,
    detectedDecimalSeparator,
    truncated,
    totalRowCount,
  };
}

function normalizeHeaderKey(header: string): string {
  return header.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
}

export function detectCsvImportPreset(headers: string[]): CsvImportPresetId {
  const normalized = new Set(headers.map(normalizeHeaderKey));

  // DeckLedger Locations
  if (
    normalized.has('location name') &&
    (normalized.has('slot label') || normalized.has('parent/group') || normalized.has('parent group')) &&
    normalized.has('capacity')
  ) {
    return 'deckledger_locations';
  }

  // DeckLedger Sales
  if (
    normalized.has('order id') &&
    (normalized.has('channel/marketplace') || normalized.has('channel marketplace') || normalized.has('channel')) &&
    normalized.has('order date') &&
    (normalized.has('gross price') || normalized.has('net profit'))
  ) {
    return 'deckledger_sales';
  }

  // TCGSales (exact TCGplayer/TCG seller sales export or generic sales export)
  if (
    (normalized.has('order #') &&
      normalized.has('order date') &&
      normalized.has('product name') &&
      (normalized.has('item price') || normalized.has('value of products'))) ||
    ((normalized.has('order id') || normalized.has('order #') || normalized.has('order number')) &&
      (normalized.has('sale date') || normalized.has('order date') || normalized.has('date')) &&
      (normalized.has('sale price') || normalized.has('gross') || normalized.has('gross price') || normalized.has('total')) &&
      (normalized.has('marketplace') || normalized.has('channel') || normalized.has('platform') || normalized.has('buyer')))
  ) {
    return 'tcgsales';
  }

  // DeckLedger Inventory Template
  if (
    normalized.has('title') &&
    normalized.has('set name') &&
    normalized.has('collector number') &&
    normalized.has('quantity') &&
    (normalized.has('purchase cost') || normalized.has('market price') || normalized.has('grader'))
  ) {
    return 'deckledger';
  }

  // TCGInventory (exact TCGInventory.csv or generic TCG inventory export)
  if (
    (normalized.has('tcgplayer id') &&
      normalized.has('product line') &&
      normalized.has('product name') &&
      (normalized.has('total quantity') || normalized.has('tcg marketplace price'))) ||
    ((normalized.has('card name') || normalized.has('title') || normalized.has('product name')) &&
      (normalized.has('set code') || normalized.has('set')) &&
      (normalized.has('collector #') || normalized.has('card #') || normalized.has('collector number')) &&
      (normalized.has('unit cost') || normalized.has('market value') || normalized.has('qty')) &&
      !normalized.has('manabox id') &&
      !normalized.has('tcgplayer id') &&
      !normalized.has('average cost paid') &&
      !normalized.has('tradelist count'))
  ) {
    return 'tcginventory';
  }

  // Mana Pool (TCGplayer-style / Native)
  if (
    normalized.has('tcgplayer id') &&
    normalized.has('total quantity') &&
    (normalized.has('my store price') || normalized.has('tcg marketplace price')) &&
    !normalized.has('product line')
  ) {
    return 'manapool_native';
  }

  // Mana Pool (ManaBox Format)
  if (
    (normalized.has('manabox id') || normalized.has('scryfall id')) &&
    normalized.has('purchase price') &&
    normalized.has('condition')
  ) {
    return 'manapool_manabox';
  }

  // TCGplayer
  if (
    normalized.has('tcgplayer id') ||
    normalized.has('add to quantity') ||
    (normalized.has('product name') && normalized.has('set name') && normalized.has('number'))
  ) {
    return 'tcgplayer';
  }

  // ManaBox
  if (
    normalized.has('name') &&
    normalized.has('set code') &&
    normalized.has('collector number') &&
    (normalized.has('purchase price') || normalized.has('manabox id') || normalized.has('misprint'))
  ) {
    return 'manabox';
  }

  // Collectr
  if (
    normalized.has('product name') &&
    normalized.has('set') &&
    (normalized.has('card number') || normalized.has('variance') || normalized.has('average cost paid'))
  ) {
    return 'collectr';
  }

  // Moxfield
  if (
    normalized.has('count') &&
    normalized.has('name') &&
    normalized.has('edition') &&
    (normalized.has('collector number') || normalized.has('tradelist count') || normalized.has('foil'))
  ) {
    return 'moxfield';
  }

  return 'custom';
}

const PRESET_ALIASES: Record<CsvImportPresetId, Partial<Record<DeckLedgerImportField, string[]>>> = {
  tcginventory: {
    title: ['product name', 'card name', 'title', 'name'],
    quantity: ['total quantity', 'qty', 'quantity', 'count'],
    quantity_delta: ['add to quantity'],
    game: ['product line', 'game', 'category'],
    set_name: ['set name', 'set'],
    set_code: ['set code', 'code'],
    collector_number: ['number', 'collector #', 'card #', 'collector number'],
    rarity: ['rarity'],
    finish: ['finish', 'foil', 'printing'],
    condition: ['condition', 'cond'],
    language: ['language', 'lang'],
    purchase_cost: ['unit cost', 'cost', 'purchase cost'],
    market_price: ['tcg market price', 'market value', 'market price', 'price'],
    list_price: ['tcg marketplace price', 'list price'],
    store_price: ['my store price'],
    reserved_qty: ['my store reserve quantity'],
    image_url: ['photo url'],
    location_name: ['location', 'location name', 'bin'],
    location_slot: ['slot', 'location slot'],
    tcgplayer_id: ['tcgplayer id'],
    sku: ['tcgplayer id', 'sku'],
    notes: ['title', 'notes'],
  },
  tcgsales: {},
  deckledger_sales: {},
  deckledger_locations: {},
  manapool_native: {
    title: ['name', 'product name', 'title'],
    quantity: ['total quantity', 'quantity', 'qty'],
    set_name: ['set', 'set name'],
    collector_number: ['collector number', 'number'],
    condition: ['condition'],
    finish: ['finish', 'foil'],
    language: ['language'],
    tcgplayer_id: ['tcgplayer id'],
    sku: ['tcgplayer id', 'sku'],
    list_price: ['tcg marketplace price', 'price'],
    store_price: ['my store price'],
  },
  manapool_manabox: {
    title: ['name', 'card name', 'title'],
    quantity: ['quantity', 'qty', 'count'],
    set_code: ['set code', 'edition'],
    set_name: ['set name', 'set'],
    collector_number: ['collector number', 'number'],
    finish: ['foil', 'finish'],
    rarity: ['rarity'],
    condition: ['condition'],
    language: ['language'],
    list_price: ['purchase price', 'price'],
    purchase_cost: ['purchase price', 'cost'],
    currency: ['purchase price currency', 'currency'],
    manabox_id: ['manabox id'],
    scryfall_id: ['scryfall id'],
    sku: ['manabox id', 'scryfall id', 'sku'],
  },
  tcgplayer: {
    title: ['product name', 'title', 'card name', 'name'],
    quantity: ['add to quantity', 'quantity', 'total quantity', 'qty'],
    game: ['product line', 'category', 'game'],
    set_name: ['set name', 'set'],
    collector_number: ['number', 'collector number', 'card number'],
    rarity: ['rarity'],
    condition: ['condition'],
    finish: ['printing', 'finish', 'foil'],
    language: ['language'],
    market_price: ['tcg market price', 'tcg marketplace price', 'market price', 'price'],
    purchase_cost: ['cost', 'purchase cost', 'unit cost'],
    tcgplayer_id: ['tcgplayer id'],
    sku: ['sku', 'tcgplayer id'],
  },
  manabox: {
    title: ['name', 'card name', 'title'],
    quantity: ['quantity', 'qty', 'count'],
    set_code: ['set code', 'edition'],
    set_name: ['set name', 'set'],
    collector_number: ['collector number', 'number'],
    finish: ['foil', 'finish'],
    condition: ['condition'],
    language: ['language'],
    purchase_cost: ['purchase price', 'cost', 'purchase cost'],
    currency: ['purchase price currency', 'currency'],
    rarity: ['rarity'],
    location_name: ['binder name', 'location'],
    sku: ['manabox id', 'scryfall id', 'sku'],
  },
  collectr: {
    title: ['product name', 'card name', 'name'],
    quantity: ['quantity', 'qty'],
    game: ['category', 'game'],
    set_name: ['set', 'set name'],
    collector_number: ['card number', 'number', 'collector number'],
    finish: ['variance', 'finish', 'foil'],
    condition: ['card condition', 'condition'],
    purchase_cost: ['average cost paid', 'cost', 'purchase cost'],
    market_price: ['market price', 'price'],
    notes: ['notes'],
    grade: ['grade'],
    grader: ['grading company', 'grader'],
  },
  moxfield: {
    title: ['name', 'card name'],
    quantity: ['count', 'quantity', 'qty'],
    set_code: ['edition', 'set code', 'set'],
    collector_number: ['collector number', 'number'],
    finish: ['foil', 'finish'],
    condition: ['condition'],
    language: ['language'],
    purchase_cost: ['purchase price', 'cost'],
    notes: ['notes', 'tags'],
  },
  deckledger: {
    deckledger_id: ['deckledger id', 'deckledger_id'],
    title: ['title', 'card name', 'name'],
    quantity: ['quantity', 'qty'],
    game: ['game', 'category'],
    set_name: ['set name'],
    set_code: ['set code'],
    collector_number: ['collector number', 'number'],
    rarity: ['rarity'],
    finish: ['finish', 'foil'],
    condition: ['condition'],
    language: ['language'],
    purchase_cost: ['purchase cost', 'cost basis', 'unit cost'],
    currency: ['currency'],
    market_price: ['market price', 'list price'],
    location_name: ['location', 'location name'],
    location_slot: ['location slot', 'slot'],
    sku: ['sku', 'external id'],
    tcgplayer_id: ['tcgplayer id'],
    notes: ['notes'],
    graded: ['graded'],
    grader: ['grader', 'grading company'],
    grade: ['grade', 'grade value'],
    cert_number: ['cert number', 'cert'],
  },
  custom: {
    deckledger_id: ['deckledger id', 'deckledger_id'],
    title: ['title', 'card name', 'product name', 'name', 'card'],
    quantity: ['quantity', 'qty', 'count', 'add to quantity', 'stock'],
    game: ['game', 'category', 'product line'],
    set_name: ['set name', 'set'],
    set_code: ['set code', 'edition'],
    collector_number: ['collector number', 'card number', 'number', '#'],
    rarity: ['rarity'],
    finish: ['finish', 'foil', 'variance', 'printing'],
    condition: ['condition', 'card condition', 'cond'],
    language: ['language', 'lang'],
    purchase_cost: ['purchase cost', 'unit cost', 'cost basis', 'purchase price', 'average cost paid', 'cost'],
    currency: ['currency'],
    market_price: ['market price', 'price', 'list price', 'tcg marketplace price'],
    location_name: ['location', 'location name', 'binder', 'box'],
    location_slot: ['location slot', 'slot'],
    sku: ['sku', 'external id', 'id'],
    tcgplayer_id: ['tcgplayer id'],
    notes: ['notes', 'note'],
    graded: ['graded'],
    grader: ['grader', 'grading company'],
    grade: ['grade', 'grade value'],
    cert_number: ['cert number', 'cert'],
  },
};

export type CsvColumnMapping = Partial<Record<DeckLedgerImportField, string>>;

export function buildInitialColumnMapping(
  headers: string[],
  preset: CsvImportPresetId,
): CsvColumnMapping {
  const headerByNormalized = new Map<string, string>();
  for (const h of headers) {
    const norm = normalizeHeaderKey(h);
    if (!headerByNormalized.has(norm)) {
      headerByNormalized.set(norm, h);
    }
  }

  const presetMap = PRESET_ALIASES[preset] ?? PRESET_ALIASES.custom;
  const fallbackMap = PRESET_ALIASES.custom;
  const mapping: CsvColumnMapping = {};

  for (const field of DECKLEDGER_IMPORT_FIELDS) {
    const candidates = [
      ...(presetMap[field.key] ?? []),
      ...(fallbackMap[field.key] ?? []),
    ];
    for (const candidate of candidates) {
      const matched = headerByNormalized.get(candidate);
      if (matched) {
        mapping[field.key] = matched;
        break;
      }
    }
  }

  return mapping;
}

export function splitConditionAndFinish(
  rawCondition?: string | null,
  rawFinish?: string | null,
  fallbackCondition = 'Near Mint',
  fallbackFinish = 'Normal',
): {condition: string; finish: string} {
  const condStr = (rawCondition ?? '').trim();
  const condLower = condStr.toLowerCase();
  const explicitFinish = (rawFinish ?? '').trim();

  let extractedFinish: string | null = null;
  if (condLower.includes('reverse holo')) {
    extractedFinish = 'Reverse Holo';
  } else if (condLower.includes('etched')) {
    extractedFinish = 'Etched';
  } else if (condLower.includes('holo')) {
    extractedFinish = 'Holo';
  } else if (condLower.includes('foil')) {
    extractedFinish = 'Foil';
  }

  return {
    condition: normalizeConditionValue(condStr, fallbackCondition),
    finish: explicitFinish
      ? normalizeFinishValue(explicitFinish, fallbackFinish)
      : extractedFinish ?? fallbackFinish,
  };
}

export function normalizeRarityValue(raw?: string | null): string {
  const val = (raw ?? '').trim().toLowerCase();
  if (!val) return '';
  if (val === 'c' || val === 'common') return 'Common';
  if (val === 'u' || val === 'uncommon') return 'Uncommon';
  if (val === 'r' || val === 'rare') return 'Rare';
  if (val === 'm' || val === 'mythic' || val === 'mythic rare') return 'Mythic';
  if (val === 'rr' || val === 'double rare') return 'Double Rare';
  if (val === 'sr' || val === 'super rare') return 'Super Rare';
  if (val === 'ur' || val === 'ultra rare') return 'Ultra Rare';
  if (val === 'sec' || val === 'secret' || val === 'secret rare') return 'Secret Rare';
  if (val === 'ir' || val === 'illustration rare') return 'Illustration Rare';
  if (val === 'sir' || val === 'special illustration rare') return 'Special Illustration Rare';
  if (val === 'promo' || val === 'p') return 'Promo';
  return raw!.trim();
}

export function sanitizeHttpsImageUrl(raw?: string | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (/^data:/i.test(trimmed)) return null;
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  return null;
}

/**
 * Mana Pool maps ManaBox's 7 condition grades to its 5 grades:
 * mint -> NM, near_mint -> LP, excellent/good -> MP, light_played/played -> HP, poor -> DMG.
 */
export function mapManaBoxConditionForManaPool(raw?: string | null, fallback = 'Near Mint'): string {
  const val = (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!val) return fallback;
  if (val === 'mint' || val === 'nm' || val === 'm') return 'Near Mint';
  if (val === 'near_mint' || val === 'lp') return 'Lightly Played';
  if (val === 'excellent' || val === 'good' || val === 'ex' || val === 'gd' || val === 'mp') {
    return 'Moderately Played';
  }
  if (val === 'light_played' || val === 'played' || val === 'pl' || val === 'hp') {
    return 'Heavily Played';
  }
  if (val === 'poor' || val === 'dmg' || val === 'damaged') return 'Damaged';
  return normalizeConditionValue(raw, fallback);
}

/**
 * Converts DeckLedger canonical conditions to full ManaBox condition grade names
 * (mint, near_mint, excellent, light_played, poor) for Mana Pool ManaBox-format exports.
 */
export function mapDeckLedgerConditionToManaPoolManaBox(condition?: string | null): string {
  const val = (condition ?? '').trim().toLowerCase();
  if (val === 'near mint' || val === 'nm' || val === 'mint' || val === 'm') return 'mint';
  if (val === 'lightly played' || val === 'lp') return 'near_mint';
  if (val === 'moderately played' || val === 'mp') return 'excellent';
  if (val === 'heavily played' || val === 'hp') return 'light_played';
  if (val === 'damaged' || val === 'dmg' || val === 'poor') return 'poor';
  return 'mint';
}

export function normalizeConditionValue(raw?: string | null, fallback = 'Near Mint'): string {
  const val = (raw ?? '').trim().toLowerCase();
  if (!val) return fallback;
  if (val === 'nm' || val === 'near mint' || val === 'near-mint' || val === 'mint' || val === 'm') {
    return 'Near Mint';
  }
  if (val === 'lp' || val === 'lightly played' || val === 'light play' || val === 'ex' || val === 'excellent') {
    return 'Lightly Played';
  }
  if (val === 'mp' || val === 'moderately played' || val === 'moderate play' || val === 'pl' || val === 'played') {
    return 'Moderately Played';
  }
  if (val === 'hp' || val === 'heavily played' || val === 'heavy play' || val === 'poor') {
    return 'Heavily Played';
  }
  if (val === 'dmg' || val === 'damaged') {
    return 'Damaged';
  }
  // Handle TCGplayer suffix style like "Near Mint Foil" or "Lightly Played Holo"
  if (val.startsWith('near mint')) return 'Near Mint';
  if (val.startsWith('lightly played')) return 'Lightly Played';
  if (val.startsWith('moderately played')) return 'Moderately Played';
  if (val.startsWith('heavily played')) return 'Heavily Played';
  if (val.startsWith('damaged')) return 'Damaged';
  return raw!.trim();
}

export function normalizeFinishValue(raw?: string | null, fallback = 'Normal'): string {
  const val = (raw ?? '').trim().toLowerCase();
  if (!val) return fallback;
  if (val === 'foil' || val === 'true' || val === 'yes' || val === '1') {
    return 'Foil';
  }
  if (val === 'nonfoil' || val === 'non-foil' || val === 'normal' || val === 'regular' || val === 'false' || val === '0') {
    return 'Normal';
  }
  if (val === 'holo' || val === 'holofoil' || val === 'holo foil') {
    return 'Holo';
  }
  if (val === 'reverse holo' || val === 'reverse_holo' || val === 'reverse holofoil' || val === 'reverse') {
    return 'Reverse Holo';
  }
  if (val === 'etched' || val === 'etched foil' || val === 'foil etched') {
    return 'Etched';
  }
  if (val === '1st edition' || val === 'first edition') {
    return '1st Edition';
  }
  return raw!.trim();
}

export function normalizeLanguageValue(raw?: string | null, fallback = 'English'): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback;
  const code = normalizeLanguage(trimmed);
  switch (code) {
    case 'EN':
      return 'English';
    case 'JP':
      return 'Japanese';
    case 'FR':
      return 'French';
    case 'DE':
      return 'German';
    case 'ES':
      return 'Spanish';
    case 'IT':
      return 'Italian';
    case 'PT':
      return 'Portuguese';
    case 'KR':
      return 'Korean';
    case 'ZH-CN':
    case 'ZH-TW':
      return 'Chinese';
    default:
      return trimmed;
  }
}

export function normalizeGameValue(raw?: string | null, fallback = 'Magic: The Gathering'): string {
  const val = (raw ?? '').trim().toLowerCase();
  if (!val) return fallback;
  if (val.includes('magic') || val === 'mtg') return 'Magic: The Gathering';
  if (val.includes('pokemon') || val.includes('pokémon') || val === 'pkmn') return 'Pokémon';
  if (val.includes('yugioh') || val.includes('yu-gi-oh') || val === 'ygo') return 'Yu-Gi-Oh!';
  if (val.includes('lorcana')) return 'Disney Lorcana';
  if (val.includes('one piece') || val === 'opcg') return 'One Piece';
  if (val.includes('flesh') || val === 'fab') return 'Flesh and Blood';
  if (val.includes('digimon')) return 'Digimon';
  if (val.includes('union arena')) return 'Union Arena';
  if (val.includes('star wars')) return 'Star Wars: Unlimited';
  if (val.includes('riftbound')) return 'Riftbound';
  return raw!.trim();
}

export interface ImportDefaults {
  game: string;
  condition: string;
  language: string;
  finish: string;
  currency: SupportedCurrency;
  defaultLocationId: string;
}

export interface MappedCsvImportRow {
  rowNumber: number;
  title: string;
  quantity: number;
  game: string;
  set_name: string;
  set_code: string;
  collector_number: string;
  rarity: string;
  finish: string;
  condition: string;
  language: string;
  purchase_cost: number;
  currency: SupportedCurrency;
  market_price: number | null;
  market_price_usd: number | null;
  list_price: number | null;
  quantity_delta: number | null;
  reserved_qty: number | null;
  store_price: number | null;
  image_url: string | null;
  location_name: string;
  location_slot: string;
  sku: string;
  deckledger_id: string | null;
  tcgplayer_id: string | null;
  notes: string;
  grading_company: string | null;
  grade_value: string | null;
  validationStatus: 'valid' | 'invalid';
  validationErrors: string[];
  matchStatus: 'pending' | 'matched' | 'needs_review' | 'invalid';
  matchReason?: string;
  matchedImageUrl?: string | null;
  rawRow: Record<string, string>;
}

function parseOptionalNumber(
  raw: string | undefined,
  decimalSeparator: '.' | ',' = '.',
): number | null {
  if (!raw) return null;
  let cleaned = raw.replace(/[^0-9.,-]/g, '');
  if (!cleaned) return null;
  if (decimalSeparator === ',') {
    // European format: 1.234,50 -> 1234.50
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeCurrencyCode(raw: string | undefined, fallback: SupportedCurrency): SupportedCurrency {
  const upper = (raw ?? '').trim().toUpperCase();
  if (upper === 'USD' || upper === 'CAD' || upper === 'EUR') {
    return upper;
  }
  return fallback;
}

export function mapAndValidateCsvRows(params: {
  headers: string[];
  rows: string[][];
  mapping: CsvColumnMapping;
  defaults: ImportDefaults;
  preset?: CsvImportPresetId;
  decimalSeparator?: '.' | ',';
}): MappedCsvImportRow[] {
  const {headers, rows, mapping, defaults, preset, decimalSeparator = '.'} = params;
  const headerIdx = new Map<string, number>();
  headers.forEach((h, i) => headerIdx.set(h, i));

  const getCell = (row: string[], field: DeckLedgerImportField): string => {
    const colName = mapping[field];
    if (!colName) return '';
    const idx = headerIdx.get(colName);
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };

  return rows.map((row, idx) => {
    const rowNumber = idx + 2; // 1-based + header row
    const errors: string[] = [];

    const rawRow: Record<string, string> = {};
    headers.forEach((h, i) => {
      rawRow[h] = row[i] ?? '';
    });

    let title = getCell(row, 'title');
    const titleFallbackCol = headers.find((h) => normalizeHeaderKey(h) === 'title');
    if (!title && titleFallbackCol) {
      const idxFallback = headerIdx.get(titleFallbackCol);
      if (idxFallback !== undefined) {
        title = (row[idxFallback] ?? '').trim();
      }
    }
    if (!title) {
      errors.push('Missing card title');
    }

    const qtyRaw = getCell(row, 'quantity');
    const qtyDeltaRaw = getCell(row, 'quantity_delta');
    const qtyDeltaParsed = qtyDeltaRaw ? Number.parseInt(qtyDeltaRaw.replace(/[^0-9-]/g, ''), 10) : NaN;
    const quantity_delta = Number.isFinite(qtyDeltaParsed) ? qtyDeltaParsed : null;

    const qtyNum = qtyRaw ? Number.parseFloat(qtyRaw.replace(/[^0-9.-]/g, '')) : NaN;
    const quantity = Number.isFinite(qtyNum) ? Math.floor(qtyNum) : 0;
    if (!qtyRaw || !Number.isFinite(qtyNum) || quantity < 1) {
      errors.push('Quantity must be at least 1');
    }

    const costRaw = getCell(row, 'purchase_cost');
    const costParsed = parseOptionalNumber(costRaw, decimalSeparator);
    if (costRaw && (costParsed === null || costParsed < 0)) {
      errors.push('Purchase cost must be >= 0');
    }
    const purchase_cost = costParsed !== null && costParsed >= 0 ? costParsed : 0;

    const priceRaw = getCell(row, 'market_price');
    const priceParsed = parseOptionalNumber(priceRaw, decimalSeparator);
    if (priceRaw && (priceParsed === null || priceParsed < 0)) {
      errors.push('Market price must be >= 0');
    }
    const market_price = priceParsed !== null && priceParsed >= 0 ? priceParsed : null;

    const listPriceRaw = getCell(row, 'list_price');
    const listPriceParsed = parseOptionalNumber(listPriceRaw, decimalSeparator);
    if (listPriceRaw && (listPriceParsed === null || listPriceParsed < 0.01)) {
      errors.push('List / Marketplace price must be >= 0.01');
    }
    const list_price = listPriceParsed !== null && listPriceParsed >= 0.01 ? listPriceParsed : null;

    const storePriceRaw = getCell(row, 'store_price');
    const storePriceParsed = parseOptionalNumber(storePriceRaw, decimalSeparator);
    const store_price = storePriceParsed !== null && storePriceParsed >= 0 ? storePriceParsed : null;

    const reservedRaw = getCell(row, 'reserved_qty');
    const reservedParsed = parseOptionalNumber(reservedRaw);
    const reserved_qty =
      reservedParsed !== null && reservedParsed >= 0 ? Math.floor(reservedParsed) : null;

    const image_url = sanitizeHttpsImageUrl(getCell(row, 'image_url'));

    const rawFinish = getCell(row, 'finish');
    const rawCondition = getCell(row, 'condition');
    const isManaPoolPreset = preset === 'manapool_native' || preset === 'manapool_manabox';
    const splitCond =
      preset === 'manapool_manabox'
        ? {
            condition: mapManaBoxConditionForManaPool(rawCondition, defaults.condition),
            finish: rawFinish
              ? normalizeFinishValue(rawFinish, defaults.finish)
              : defaults.finish,
          }
        : splitConditionAndFinish(
            rawCondition,
            rawFinish,
            defaults.condition,
            defaults.finish,
          );
    const condition = splitCond.condition;
    const finish =
      isManaPoolPreset && splitCond.finish === 'Etched'
        ? 'Etched Foil'
        : splitCond.finish;
    const rawLanguage = getCell(row, 'language');
    const rawGame = getCell(row, 'game');
    const set_name = getCell(row, 'set_name');
    const set_code = getCell(row, 'set_code').toUpperCase();
    const collector_number = getCell(row, 'collector_number');
    const rarity = normalizeRarityValue(getCell(row, 'rarity'));
    const currency = normalizeCurrencyCode(
      getCell(row, 'currency'),
      isManaPoolPreset ? 'USD' : defaults.currency,
    );
    const location_name = getCell(row, 'location_name');
    const location_slot = getCell(row, 'location_slot');
    const tcgplayer_id = getCell(row, 'tcgplayer_id') ? String(getCell(row, 'tcgplayer_id')) : null;
    const deckledger_id = getCell(row, 'deckledger_id') ? String(getCell(row, 'deckledger_id')) : null;
    const manabox_id = getCell(row, 'manabox_id');
    const scryfall_id = getCell(row, 'scryfall_id');
    const sku =
      getCell(row, 'sku') ||
      `CSV-${(set_code || 'GEN').slice(0, 6)}-${(collector_number || String(rowNumber)).replace(/[^A-Za-z0-9]/g, '')}`;

    // For Mana Pool Native, My Store Price overrides TCG Marketplace Price
    const effectiveListPrice =
      preset === 'manapool_native'
        ? store_price ?? list_price
        : list_price ?? store_price;

    const gradedRaw = getCell(row, 'graded').toLowerCase();
    const graderRaw = getCell(row, 'grader');
    const gradeRaw = getCell(row, 'grade');
    const certRaw = getCell(row, 'cert_number');
    const isGraded =
      gradedRaw === 'true' ||
      gradedRaw === 'yes' ||
      gradedRaw === '1' ||
      Boolean(graderRaw && gradeRaw);

    const baseNotes = getCell(row, 'notes');
    const notesParts = [baseNotes && baseNotes !== title ? baseNotes : ''];
    if (manabox_id) notesParts.push(`ManaBox:${manabox_id}`);
    if (scryfall_id) notesParts.push(`Scryfall:${scryfall_id}`);
    if (certRaw) {
      notesParts.push(`Cert #${certRaw}`);
    }
    const notes = notesParts.filter(Boolean).join(' · ');

    const isInvalid = errors.length > 0;
    const market_price_usd =
      market_price !== null && currency === 'USD' ? market_price : null;

    return {
      rowNumber,
      title,
      quantity: Math.max(0, quantity),
      game: normalizeGameValue(rawGame, defaults.game),
      set_name: set_name || set_code || 'Unknown Set',
      set_code,
      collector_number,
      rarity,
      finish,
      condition,
      language: normalizeLanguageValue(rawLanguage, defaults.language),
      purchase_cost,
      currency,
      market_price: currency === 'USD' ? null : market_price,
      market_price_usd,
      list_price: effectiveListPrice,
      quantity_delta,
      reserved_qty,
      store_price,
      image_url,
      location_name,
      location_slot,
      sku,
      deckledger_id,
      tcgplayer_id,
      notes,
      grading_company: isGraded ? graderRaw || null : null,
      grade_value: isGraded ? gradeRaw || null : null,
      validationStatus: isInvalid ? 'invalid' : 'valid',
      validationErrors: errors,
      matchStatus: isInvalid ? 'invalid' : 'pending',
      matchReason: isInvalid ? errors.join('; ') : undefined,
      rawRow,
    };
  });
}

export type DuplicateImportMode = 'merge' | 'separate';

export function buildInventoryDuplicateKey(params: {
  game: string;
  set_code?: string | null;
  set_name?: string | null;
  card_number?: string | null;
  finish?: string | null;
  condition?: string | null;
  language?: string | null;
  location_id?: string | null;
}): string {
  const norm = (v?: string | null) => (v ?? '').trim().toLowerCase();
  const setKey = norm(params.set_code) || norm(params.set_name);
  return [
    norm(params.game),
    setKey,
    norm(params.card_number),
    norm(params.finish || 'Normal'),
    norm(params.condition || 'Near Mint'),
    norm(params.language || 'English'),
    norm(params.location_id),
  ].join('|');
}

export type InventoryQuantityMode = 'add' | 'exact' | 'full_sync';

export interface InventoryRollbackSnapshot {
  id: string;
  quantity: number;
  list_price: number;
  market_price: number | null;
  status: InventoryItem['status'];
  location_id: string | null;
  location_slot: string | null;
}

export interface InventoryImportDiffSummary {
  newRowsCount: number;
  updatedQuantityCount: number;
  priceChangedCount: number;
  zeroedOutCount: number;
  netValueDelta: number;
}

export function planInventoryImportBatch(params: {
  orgId: string;
  rows: MappedCsvImportRow[];
  existingItems: InventoryItem[];
  locations: StorageLocation[];
  defaultLocationId: string | null;
  duplicateMode: DuplicateImportMode;
  quantityMode?: InventoryQuantityMode;
  organization: Organization;
  nowIso?: string;
}): {
  inserts: InventoryItem[];
  updates: InventoryItem[];
  addedCount: number;
  mergedCount: number;
  zeroedCount: number;
  previousSnapshots: InventoryRollbackSnapshot[];
} {
  const {
    orgId,
    rows,
    existingItems,
    locations,
    defaultLocationId,
    duplicateMode,
    quantityMode = 'add',
    organization,
    nowIso = new Date().toISOString(),
  } = params;

  const currencyCtx = getOrgCurrencyContext(organization);
  const locationByName = new Map<string, StorageLocation>();
  for (const loc of locations) {
    locationByName.set(loc.name.trim().toLowerCase(), loc);
  }

  const existingById = new Map<string, InventoryItem>();
  const existingByKey = new Map<string, InventoryItem>();
  for (const item of existingItems) {
    if (item.deleted_at || item.status === 'archived') continue;
    existingById.set(item.id, item);
    if (duplicateMode === 'merge' || quantityMode !== 'add') {
      const key = buildInventoryDuplicateKey({
        game: item.category,
        set_name: item.set_name,
        card_number: item.card_number,
        finish: item.finish,
        condition: item.condition,
        language: item.language,
        location_id: item.location_id,
      });
      if (!existingByKey.has(key)) {
        existingByKey.set(key, item);
      }
    }
  }

  const insertsByKey = new Map<string, InventoryItem>();
  const updatesById = new Map<string, InventoryItem>();
  const snapshotsById = new Map<string, InventoryRollbackSnapshot>();
  const touchedExistingIds = new Set<string>();
  const inserts: InventoryItem[] = [];
  let addedCount = 0;
  let mergedCount = 0;
  let zeroedCount = 0;

  const recordSnapshot = (item: InventoryItem) => {
    if (!snapshotsById.has(item.id)) {
      snapshotsById.set(item.id, {
        id: item.id,
        quantity: item.quantity,
        list_price: item.list_price,
        market_price: item.market_price,
        status: item.status,
        location_id: item.location_id,
        location_slot: item.location_slot,
      });
    }
  };

  for (const row of rows) {
    if (row.validationStatus === 'invalid' || row.quantity < 1) {
      continue;
    }

    const matchedLoc = row.location_name
      ? locationByName.get(row.location_name.trim().toLowerCase())
      : undefined;
    const resolvedLocationId = matchedLoc?.id ?? (defaultLocationId || null);

    // Compute workspace-currency market price from USD if catalog matched
    const convertedMarketPrice =
      row.market_price !== null
        ? row.market_price
        : row.market_price_usd !== null
          ? convertAmount(
              row.market_price_usd,
              'USD',
              currencyCtx.baseCurrency,
              currencyCtx.fxRates,
              currencyCtx.fxBufferPct,
            )
          : null;

    const rawListPrice = row.list_price ?? row.store_price;
    const convertedListPrice =
      rawListPrice !== null
        ? row.currency === 'USD' && currencyCtx.baseCurrency !== 'USD'
          ? convertAmount(
              rawListPrice,
              'USD',
              currencyCtx.baseCurrency,
              currencyCtx.fxRates,
              currencyCtx.fxBufferPct,
            )
          : rawListPrice
        : convertedMarketPrice ?? 0;

    // 1. Exact round-trip match via deckledger_id (updates exact row even if name/slot changed)
    const idMatched = row.deckledger_id ? existingById.get(row.deckledger_id) : undefined;
    if (idMatched) {
      recordSnapshot(idMatched);
      touchedExistingIds.add(idMatched.id);
      const current = updatesById.get(idMatched.id) ?? idMatched;
      const nextQty = quantityMode === 'add' ? current.quantity + row.quantity : row.quantity;
      const nextListPrice =
        rawListPrice !== null ? (convertedListPrice ?? current.list_price) : current.list_price;
      const nextMarketPrice =
        convertedMarketPrice !== null ? convertedMarketPrice : current.market_price;
      const updated: InventoryItem = {
        ...current,
        title: row.title || current.title,
        set_name: row.set_name && row.set_name !== 'Unknown Set' ? row.set_name : current.set_name,
        card_number: row.collector_number || current.card_number,
        condition: row.condition || current.condition,
        finish: row.finish || current.finish,
        language: row.language || current.language,
        quantity: nextQty,
        list_price: nextListPrice,
        market_price: nextMarketPrice,
        location_id: row.location_name ? resolvedLocationId : current.location_id,
        location_slot: row.location_slot || current.location_slot,
        status: nextQty > 0 ? (current.status === 'sold_out' ? 'in_stock' : current.status) : 'sold_out',
        notes: row.notes || current.notes,
        updated_at: nowIso,
      };
      updatesById.set(idMatched.id, updated);
      mergedCount += 1;
      continue;
    }

    if (duplicateMode === 'merge' || quantityMode !== 'add') {
      const key = buildInventoryDuplicateKey({
        game: row.game,
        set_code: row.set_code,
        set_name: row.set_name,
        card_number: row.collector_number,
        finish: row.finish,
        condition: row.condition,
        language: row.language,
        location_id: resolvedLocationId,
      });
      const altKey = buildInventoryDuplicateKey({
        game: row.game,
        set_name: row.set_name,
        card_number: row.collector_number,
        finish: row.finish,
        condition: row.condition,
        language: row.language,
        location_id: resolvedLocationId,
      });

      const existing = existingByKey.get(key) ?? existingByKey.get(altKey);
      if (existing) {
        recordSnapshot(existing);
        touchedExistingIds.add(existing.id);
        const current = updatesById.get(existing.id) ?? existing;
        const nextQty = quantityMode === 'add' ? current.quantity + row.quantity : row.quantity;
        const updated: InventoryItem = {
          ...current,
          quantity: nextQty,
          list_price: rawListPrice !== null ? (convertedListPrice ?? current.list_price) : current.list_price,
          market_price: convertedMarketPrice !== null ? convertedMarketPrice : current.market_price,
          status: nextQty > 0 && current.status === 'sold_out' ? 'in_stock' : current.status,
          updated_at: nowIso,
        };
        updatesById.set(existing.id, updated);
        mergedCount += 1;
        continue;
      }

      const pendingInsert = insertsByKey.get(key) ?? insertsByKey.get(altKey);
      if (pendingInsert) {
        pendingInsert.quantity =
          quantityMode === 'add' ? pendingInsert.quantity + row.quantity : row.quantity;
        mergedCount += 1;
        continue;
      }

      const created: InventoryItem = {
        id: crypto.randomUUID(),
        org_id: orgId,
        sku: row.sku,
        category: row.game,
        title: row.title,
        set_name: row.set_name,
        card_number: row.collector_number,
        condition: row.condition,
        finish: row.finish,
        language: row.language,
        grading_company: row.grading_company,
        grade_value: row.grade_value,
        quantity: row.quantity,
        is_bulk: false,
        cost_basis: row.purchase_cost,
        purchase_cost: row.purchase_cost,
        market_price: convertedMarketPrice,
        market_price_usd: row.market_price_usd,
        list_price: convertedListPrice ?? 0,
        location_id: resolvedLocationId,
        location_slot: row.location_slot || null,
        image_url: row.matchedImageUrl ?? row.image_url ?? null,
        status: 'in_stock',
        notes:
          row.matchStatus === 'needs_review'
            ? [row.notes, 'Needs Review (CSV Import)'].filter(Boolean).join(' · ')
            : row.notes || 'Imported via CSV Importer',
        tcgplayer_id: row.tcgplayer_id,
        created_at: nowIso,
        updated_at: nowIso,
      };
      inserts.push(created);
      insertsByKey.set(key, created);
      insertsByKey.set(altKey, created);
      addedCount += 1;
      continue;
    }

    // Separate row mode
    const created: InventoryItem = {
      id: crypto.randomUUID(),
      org_id: orgId,
      sku: row.sku,
      category: row.game,
      title: row.title,
      set_name: row.set_name,
      card_number: row.collector_number,
      condition: row.condition,
      finish: row.finish,
      language: row.language,
      grading_company: row.grading_company,
      grade_value: row.grade_value,
      quantity: row.quantity,
      is_bulk: false,
      cost_basis: row.purchase_cost,
      purchase_cost: row.purchase_cost,
      market_price: convertedMarketPrice,
      market_price_usd: row.market_price_usd,
      list_price: convertedListPrice ?? 0,
      location_id: resolvedLocationId,
      location_slot: row.location_slot || null,
      image_url: row.matchedImageUrl ?? row.image_url ?? null,
      status: 'in_stock',
      notes:
        row.matchStatus === 'needs_review'
          ? [row.notes, 'Needs Review (CSV Import)'].filter(Boolean).join(' · ')
          : row.notes || 'Imported via CSV Importer',
      tcgplayer_id: row.tcgplayer_id,
      created_at: nowIso,
      updated_at: nowIso,
    };
    inserts.push(created);
    addedCount += 1;
  }

  // Full Inventory Sync: zero out unlisted active/in-stock items
  if (quantityMode === 'full_sync') {
    for (const item of existingItems) {
      if (item.deleted_at || item.status === 'archived') continue;
      if (touchedExistingIds.has(item.id) || item.quantity <= 0) continue;
      recordSnapshot(item);
      updatesById.set(item.id, {
        ...item,
        quantity: 0,
        status: 'sold_out',
        updated_at: nowIso,
      });
      zeroedCount += 1;
    }
  }

  return {
    inserts,
    updates: Array.from(updatesById.values()),
    addedCount,
    mergedCount,
    zeroedCount,
    previousSnapshots: Array.from(snapshotsById.values()),
  };
}

export function computeInventoryImportDiffSummary(params: {
  inserts: InventoryItem[];
  updates: InventoryItem[];
  existingItems: InventoryItem[];
}): InventoryImportDiffSummary {
  const {inserts, updates, existingItems} = params;
  const existingById = new Map(existingItems.map((i) => [i.id, i]));

  let updatedQuantityCount = 0;
  let priceChangedCount = 0;
  let zeroedOutCount = 0;
  let netValueDelta = 0;

  for (const ins of inserts) {
    const unitVal = ins.list_price > 0 ? ins.list_price : (ins.market_price ?? 0);
    netValueDelta += unitVal * ins.quantity;
  }

  for (const upd of updates) {
    const prev = existingById.get(upd.id);
    if (!prev) continue;
    if (prev.quantity !== upd.quantity) {
      updatedQuantityCount += 1;
      if (upd.quantity === 0 && prev.quantity > 0) {
        zeroedOutCount += 1;
      }
    }
    if (
      Math.abs((prev.list_price ?? 0) - (upd.list_price ?? 0)) >= 0.01 ||
      Math.abs((prev.market_price ?? 0) - (upd.market_price ?? 0)) >= 0.01
    ) {
      priceChangedCount += 1;
    }
    const prevUnit = prev.list_price > 0 ? prev.list_price : (prev.market_price ?? 0);
    const nextUnit = upd.list_price > 0 ? upd.list_price : (upd.market_price ?? 0);
    netValueDelta += nextUnit * upd.quantity - prevUnit * prev.quantity;
  }

  return {
    newRowsCount: inserts.length,
    updatedQuantityCount,
    priceChangedCount,
    zeroedOutCount,
    netValueDelta,
  };
}

export function sanitizeCsvExportCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const raw = String(value).replace(/\r?\n/g, ' ').trim();
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildProblemRowsCsv(rows: MappedCsvImportRow[]): string {
  const problemRows = rows.filter(
    (r) => r.validationStatus === 'invalid' || r.matchStatus === 'needs_review',
  );
  const headers = [
    'Row #',
    'Status',
    'Reason',
    'Title',
    'Game',
    'Set Name',
    'Set Code',
    'Collector Number',
    'Finish',
    'Condition',
    'Language',
    'Quantity',
    'Purchase Cost',
    'Market Price',
  ];
  const lines = [
    headers.map((h) => sanitizeCsvExportCell(h)).join(','),
    ...problemRows.map((r) =>
      [
        r.rowNumber,
        r.validationStatus === 'invalid' ? 'Invalid' : 'Needs Review',
        r.matchReason || r.validationErrors.join('; '),
        r.title,
        r.game,
        r.set_name,
        r.set_code,
        r.collector_number,
        r.finish,
        r.condition,
        r.language,
        r.quantity,
        r.purchase_cost,
        r.market_price ?? '',
      ]
        .map((cell) => sanitizeCsvExportCell(cell))
        .join(','),
    ),
  ];
  return lines.join('\r\n');
}

export const DECKLEDGER_TEMPLATE_HEADERS = [
  'Title',
  'Game',
  'Set Name',
  'Set Code',
  'Collector Number',
  'Rarity',
  'Finish',
  'Condition',
  'Language',
  'Quantity',
  'Purchase Cost',
  'Currency',
  'Market Price',
  'Location',
  'Location Slot',
  'SKU',
  'TCGplayer ID',
  'Notes',
  'Graded',
  'Grader',
  'Grade',
  'Cert Number',
];

export const DECKLEDGER_TEMPLATE_CSV = [
  DECKLEDGER_TEMPLATE_HEADERS.join(','),
  [
    'Charizard ex',
    'Pokémon',
    'Obsidian Flames',
    'OBF',
    '125/197',
    'Double Rare',
    'Holo',
    'Near Mint',
    'English',
    '2',
    '4.50',
    'USD',
    '8.25',
    'Singles Cabinet A',
    'A-012',
    'PKM-OBF-125',
    '509949',
    'Fresh pack pull',
    'false',
    '',
    '',
    '',
  ]
    .map((c) => sanitizeCsvExportCell(c))
    .join(','),
].join('\r\n');

// ============================================================================
// Sales & Locations CSV Import Support (CSV Hub)
// ============================================================================

export type DeckLedgerSalesImportField =
  | 'external_order_id'
  | 'platform'
  | 'ordered_at'
  | 'buyer_name'
  | 'game'
  | 'set_name'
  | 'item_title'
  | 'card_number'
  | 'rarity'
  | 'condition'
  | 'external_sku'
  | 'set_number'
  | 'quantity'
  | 'unit_price'
  | 'gross_price'
  | 'fee_amount'
  | 'shipping_amount'
  | 'shipping_cost'
  | 'weight_oz'
  | 'net_profit'
  | 'currency'
  | 'status';

export type DeckLedgerLocationImportField =
  | 'name'
  | 'prefix'
  | 'zone'
  | 'max_capacity'
  | 'is_active';

export interface SalesImportFieldDef {
  key: DeckLedgerSalesImportField;
  label: string;
  required: boolean;
}

export interface LocationImportFieldDef {
  key: DeckLedgerLocationImportField;
  label: string;
  required: boolean;
}

export const DECKLEDGER_SALES_IMPORT_FIELDS: SalesImportFieldDef[] = [
  {key: 'external_order_id', label: 'Order # / Order ID', required: true},
  {key: 'platform', label: 'Channel / Marketplace', required: false},
  {key: 'ordered_at', label: 'Order Date', required: true},
  {key: 'buyer_name', label: 'Buyer Name / Reference', required: false},
  {key: 'game', label: 'Product Line / Game', required: false},
  {key: 'set_name', label: 'Set Name', required: false},
  {key: 'item_title', label: 'Product Name / Item Title', required: true},
  {key: 'card_number', label: 'Card Number', required: false},
  {key: 'rarity', label: 'Rarity', required: false},
  {key: 'condition', label: 'Condition', required: false},
  {key: 'external_sku', label: 'SKU / TCGplayer Id', required: false},
  {key: 'set_number', label: 'Set / Collector #', required: false},
  {key: 'quantity', label: 'Quantity', required: true},
  {key: 'unit_price', label: 'Item Price (Unit)', required: false},
  {key: 'gross_price', label: 'Value of Products / Gross Price', required: true},
  {key: 'fee_amount', label: 'Marketplace Fee', required: false},
  {key: 'shipping_amount', label: 'Shipping Charged (Buyer Paid)', required: false},
  {key: 'shipping_cost', label: 'Shipping Cost (Seller Label)', required: false},
  {key: 'weight_oz', label: 'Product Weight (oz)', required: false},
  {key: 'net_profit', label: 'Net Profit', required: false},
  {key: 'currency', label: 'Currency', required: false},
  {key: 'status', label: 'Order Status', required: false},
];

export const DECKLEDGER_LOCATION_IMPORT_FIELDS: LocationImportFieldDef[] = [
  {key: 'name', label: 'Location Name', required: true},
  {key: 'prefix', label: 'Prefix / Code', required: false},
  {key: 'zone', label: 'Type / Parent Group', required: false},
  {key: 'max_capacity', label: 'Capacity', required: false},
  {key: 'is_active', label: 'Status (Active / Inactive)', required: false},
];

export type SalesCsvColumnMapping = Partial<Record<DeckLedgerSalesImportField, string>>;
export type LocationCsvColumnMapping = Partial<Record<DeckLedgerLocationImportField, string>>;

const SALES_ALIASES: Record<DeckLedgerSalesImportField, string[]> = {
  external_order_id: ['order #', 'order id', 'order number', 'external order id', 'id'],
  platform: ['channel/marketplace', 'channel marketplace', 'channel', 'marketplace', 'platform'],
  ordered_at: ['order date', 'sale date', 'date', 'ordered at', 'created at'],
  buyer_name: ['buyer name', 'buyer/ref', 'buyer ref', 'buyer', 'customer', 'reference'],
  game: ['product line', 'game', 'category'],
  set_name: ['set name', 'set'],
  item_title: ['product name', 'item title', 'title', 'card name', 'item'],
  card_number: ['number', 'card number', 'collector number'],
  rarity: ['rarity'],
  condition: ['condition', 'card condition'],
  external_sku: ['sku / tcgplayer id', 'sku/tcgplayer id', 'tcgplayer id', 'sku'],
  set_number: ['set/number', 'set number', 'collector #'],
  quantity: ['quantity', 'qty', 'count'],
  unit_price: ['item price', 'unit price', 'price'],
  gross_price: ['value of products', 'gross price', 'sale price', 'gross', 'total', 'subtotal', 'item price'],
  fee_amount: ['marketplace fee', 'fee', 'fees', 'fee amount'],
  shipping_amount: ['shipping paid', 'shipping charged', 'shipping', 'shipping amount'],
  shipping_cost: ['shipping cost', 'label cost', 'postage cost', 'shipping_cost'],
  weight_oz: ['product weight (oz)', 'weight (oz)', 'weight oz', 'weight'],
  net_profit: ['net profit', 'net', 'payout'],
  currency: ['currency'],
  status: ['order status', 'status'],
};

const LOCATION_ALIASES: Record<DeckLedgerLocationImportField, string[]> = {
  name: ['location name', 'name', 'location', 'title'],
  prefix: ['prefix', 'slot label', 'code', 'bin code'],
  zone: ['parent/group', 'parent group', 'type', 'zone', 'group'],
  max_capacity: ['capacity', 'max capacity', 'slots'],
  is_active: ['status', 'active', 'is active'],
};

export function buildSalesColumnMapping(headers: string[]): SalesCsvColumnMapping {
  const headerByNormalized = new Map<string, string>();
  for (const h of headers) {
    const k = normalizeHeaderKey(h);
    if (!headerByNormalized.has(k)) headerByNormalized.set(k, h);
  }
  const mapping: SalesCsvColumnMapping = {};
  for (const field of DECKLEDGER_SALES_IMPORT_FIELDS) {
    for (const alias of SALES_ALIASES[field.key]) {
      const matched = headerByNormalized.get(alias);
      if (matched) {
        mapping[field.key] = matched;
        break;
      }
    }
  }
  return mapping;
}

export function buildLocationsColumnMapping(headers: string[]): LocationCsvColumnMapping {
  const headerByNormalized = new Map<string, string>();
  for (const h of headers) {
    const k = normalizeHeaderKey(h);
    if (!headerByNormalized.has(k)) headerByNormalized.set(k, h);
  }
  const mapping: LocationCsvColumnMapping = {};
  for (const field of DECKLEDGER_LOCATION_IMPORT_FIELDS) {
    for (const alias of LOCATION_ALIASES[field.key]) {
      const matched = headerByNormalized.get(alias);
      if (matched) {
        mapping[field.key] = matched;
        break;
      }
    }
  }
  return mapping;
}

export interface MappedSalesCsvRow {
  rowNumber: number;
  external_order_id: string;
  platform: 'ebay' | 'shopify' | 'wix' | 'square' | 'manual';
  ordered_at: string;
  buyer_name: string;
  game: string;
  set_name: string;
  item_title: string;
  card_number: string;
  rarity: string;
  condition: string;
  finish: string;
  external_sku: string;
  set_number: string;
  quantity: number;
  unit_price: number;
  gross_price: number;
  fee_amount: number | null;
  shipping_amount: number;
  shipping_cost?: number | null;
  weight_oz: number | null;
  net_profit: number;
  currency: SupportedCurrency;
  status: 'pending' | 'paid' | 'packed' | 'shipped' | 'canceled' | 'refunded';
  validationStatus: 'valid' | 'invalid';
  validationErrors: string[];
  rawRow: Record<string, string>;
}

function normalizeOrderPlatform(raw: string): 'ebay' | 'shopify' | 'wix' | 'square' | 'manual' {
  const val = raw.trim().toLowerCase();
  if (val.includes('ebay')) return 'ebay';
  if (val.includes('shopify')) return 'shopify';
  if (val.includes('wix')) return 'wix';
  if (val.includes('square')) return 'square';
  return 'manual';
}

function normalizeOrderStatus(
  raw: string,
): 'pending' | 'paid' | 'packed' | 'shipped' | 'canceled' | 'refunded' {
  const val = raw.trim().toLowerCase();
  if (val === 'pending') return 'pending';
  if (val === 'packed') return 'packed';
  if (val === 'shipped' || val === 'delivered' || val === 'completed' || val === 'fulfilled') {
    return 'shipped';
  }
  if (val === 'canceled' || val === 'cancelled') return 'canceled';
  if (val === 'refunded') return 'refunded';
  return 'paid';
}

export type SalesDateFormat = 'MM/DD/YYYY' | 'DD/MM/YYYY';

export function detectAmbiguousSalesDates(params: {
  headers: string[];
  rows: string[][];
  mapping: SalesCsvColumnMapping;
}): string[] {
  const dateCol = params.mapping.ordered_at;
  if (!dateCol) return [];
  const idx = params.headers.indexOf(dateCol);
  if (idx === -1) return [];

  const samples: string[] = [];
  for (const row of params.rows) {
    const val = (row[idx] ?? '').trim();
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+.*)?$/.exec(val);
    if (!m) continue;
    const a = Number.parseInt(m[1], 10);
    const b = Number.parseInt(m[2], 10);
    if (a >= 1 && a <= 12 && b >= 1 && b <= 12 && a !== b) {
      samples.push(val);
      if (samples.length >= 5) break;
    }
  }
  return samples;
}

export function parseSalesOrderDate(
  raw: string,
  dateFormat: SalesDateFormat = 'MM/DD/YYYY',
): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+.*)?$/.exec(trimmed);
  if (slashMatch) {
    const first = Number.parseInt(slashMatch[1], 10);
    const second = Number.parseInt(slashMatch[2], 10);
    const year = Number.parseInt(slashMatch[3], 10);
    const month = dateFormat === 'DD/MM/YYYY' ? second : first;
    const day = dateFormat === 'DD/MM/YYYY' ? first : second;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function mapAndValidateSalesCsvRows(params: {
  headers: string[];
  rows: string[][];
  mapping: SalesCsvColumnMapping;
  defaultCurrency: SupportedCurrency;
  dateFormat?: SalesDateFormat;
  decimalSeparator?: '.' | ',';
}): MappedSalesCsvRow[] {
  const {
    headers,
    rows,
    mapping,
    defaultCurrency,
    dateFormat = 'MM/DD/YYYY',
    decimalSeparator = '.',
  } = params;
  const headerIdx = new Map<string, number>();
  headers.forEach((h, i) => headerIdx.set(h, i));

  const getCell = (row: string[], field: DeckLedgerSalesImportField): string => {
    const colName = mapping[field];
    if (!colName) return '';
    const idx = headerIdx.get(colName);
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };

  return rows.map((row, idx) => {
    const rowNumber = idx + 2;
    const errors: string[] = [];
    const rawRow: Record<string, string> = {};
    headers.forEach((h, i) => {
      rawRow[h] = row[i] ?? '';
    });

    const external_order_id = getCell(row, 'external_order_id');
    if (!external_order_id) errors.push('Missing Order ID');

    const item_title = getCell(row, 'item_title');
    if (!item_title) errors.push('Missing Item Title');

    const dateRaw = getCell(row, 'ordered_at');
    const parsedDate = dateRaw ? parseSalesOrderDate(dateRaw, dateFormat) : null;
    if (!dateRaw || !parsedDate || Number.isNaN(parsedDate.getTime())) {
      errors.push('Invalid Order Date');
    }

    const qtyRaw = getCell(row, 'quantity');
    const qtyNum = qtyRaw ? Number.parseFloat(qtyRaw.replace(/[^0-9.-]/g, '')) : NaN;
    const quantity = Number.isFinite(qtyNum) ? Math.floor(qtyNum) : 0;
    if (!qtyRaw || !Number.isFinite(qtyNum) || quantity < 1) {
      errors.push('Quantity must be >= 1');
    }

    const unitPriceRaw = getCell(row, 'unit_price');
    const unitPriceParsed = parseOptionalNumber(unitPriceRaw, decimalSeparator);

    const grossRaw = getCell(row, 'gross_price');
    const grossParsed = parseOptionalNumber(grossRaw, decimalSeparator);
    const derivedGross =
      grossParsed !== null && grossParsed >= 0
        ? grossParsed
        : unitPriceParsed !== null && unitPriceParsed >= 0
          ? unitPriceParsed * Math.max(1, quantity)
          : null;

    if (derivedGross === null || derivedGross < 0) {
      errors.push('Gross Price must be >= 0');
    }
    const gross_price = derivedGross !== null && derivedGross >= 0 ? derivedGross : 0;
    const unit_price =
      unitPriceParsed !== null && unitPriceParsed >= 0
        ? unitPriceParsed
        : quantity > 0
          ? gross_price / quantity
          : gross_price;

    const feeRaw = getCell(row, 'fee_amount');
    const feeParsed = parseOptionalNumber(feeRaw, decimalSeparator);
    const fee_amount = feeRaw && feeParsed !== null && feeParsed >= 0 ? feeParsed : null;

    const shippingParsed = parseOptionalNumber(getCell(row, 'shipping_amount'), decimalSeparator);
    const shipping_amount = shippingParsed !== null && shippingParsed >= 0 ? shippingParsed : 0;

    const shippingCostParsed = parseOptionalNumber(getCell(row, 'shipping_cost'), decimalSeparator);
    const shipping_cost =
      shippingCostParsed !== null && shippingCostParsed >= 0 ? shippingCostParsed : null;

    const weightParsed = parseOptionalNumber(getCell(row, 'weight_oz'), decimalSeparator);
    const weight_oz = weightParsed !== null && weightParsed >= 0 ? weightParsed : null;

    const netParsed = parseOptionalNumber(getCell(row, 'net_profit'), decimalSeparator);
    const net_profit =
      netParsed !== null ? netParsed : Math.max(0, gross_price - (fee_amount ?? 0) - shipping_amount);

    const game = normalizeGameValue(getCell(row, 'game'), '');
    const set_name = getCell(row, 'set_name');
    const card_number = getCell(row, 'card_number');
    const rarity = normalizeRarityValue(getCell(row, 'rarity'));
    const {condition, finish} = splitConditionAndFinish(getCell(row, 'condition'));
    const external_sku = getCell(row, 'external_sku');
    const set_number =
      getCell(row, 'set_number') ||
      [set_name, card_number].filter(Boolean).join(' ') ||
      external_sku;

    return {
      rowNumber,
      external_order_id,
      platform: normalizeOrderPlatform(getCell(row, 'platform')),
      ordered_at:
        parsedDate && !Number.isNaN(parsedDate.getTime())
          ? parsedDate.toISOString()
          : new Date().toISOString(),
      buyer_name: getCell(row, 'buyer_name') || 'CSV Import',
      game,
      set_name,
      item_title,
      card_number,
      rarity,
      condition,
      finish,
      external_sku,
      set_number,
      quantity: Math.max(0, quantity),
      unit_price,
      gross_price,
      fee_amount,
      shipping_amount,
      shipping_cost,
      weight_oz,
      net_profit,
      currency: normalizeCurrencyCode(getCell(row, 'currency'), defaultCurrency || 'USD'),
      status: normalizeOrderStatus(getCell(row, 'status')),
      validationStatus: errors.length > 0 ? 'invalid' : 'valid',
      validationErrors: errors,
      rawRow,
    };
  });
}

export interface MappedLocationCsvRow {
  rowNumber: number;
  name: string;
  prefix: string;
  zone: string;
  max_capacity: number;
  is_active: boolean;
  validationStatus: 'valid' | 'invalid';
  validationErrors: string[];
  rawRow: Record<string, string>;
}

export function mapAndValidateLocationsCsvRows(params: {
  headers: string[];
  rows: string[][];
  mapping: LocationCsvColumnMapping;
}): MappedLocationCsvRow[] {
  const {headers, rows, mapping} = params;
  const headerIdx = new Map<string, number>();
  headers.forEach((h, i) => headerIdx.set(h, i));

  const getCell = (row: string[], field: DeckLedgerLocationImportField): string => {
    const colName = mapping[field];
    if (!colName) return '';
    const idx = headerIdx.get(colName);
    return idx === undefined ? '' : (row[idx] ?? '').trim();
  };

  return rows.map((row, idx) => {
    const rowNumber = idx + 2;
    const errors: string[] = [];
    const rawRow: Record<string, string> = {};
    headers.forEach((h, i) => {
      rawRow[h] = row[i] ?? '';
    });

    const name = getCell(row, 'name');
    if (!name) errors.push('Missing Location Name');

    const rawPrefix = getCell(row, 'prefix');
    const derivedPrefix =
      rawPrefix ||
      name
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 6) ||
      `LOC${rowNumber}`;

    const capRaw = getCell(row, 'max_capacity');
    const capParsed = parseOptionalNumber(capRaw);
    if (capRaw && (capParsed === null || capParsed < 1)) {
      errors.push('Capacity must be >= 1');
    }
    const max_capacity = capParsed !== null && capParsed >= 1 ? Math.floor(capParsed) : 500;

    const statusRaw = getCell(row, 'is_active').toLowerCase();
    const is_active =
      statusRaw === 'inactive' || statusRaw === 'archived' || statusRaw === 'false' || statusRaw === '0'
        ? false
        : true;

    return {
      rowNumber,
      name,
      prefix: derivedPrefix.toUpperCase(),
      zone: getCell(row, 'zone') || 'Main',
      max_capacity,
      is_active,
      validationStatus: errors.length > 0 ? 'invalid' : 'valid',
      validationErrors: errors,
      rawRow,
    };
  });
}

export interface CsvProblemRowRecord {
  rowNumber: number;
  status: string;
  reason: string;
  summary: string;
  rawRow?: Record<string, string>;
}

export function buildGenericProblemRowsCsv(problemRows: CsvProblemRowRecord[]): string {
  const headers = ['Row #', 'Status', 'Reason', 'Summary'];
  const lines = [
    headers.map((h) => sanitizeCsvExportCell(h)).join(','),
    ...problemRows.map((r) =>
      [r.rowNumber, r.status, r.reason, r.summary]
        .map((cell) => sanitizeCsvExportCell(cell))
        .join(','),
    ),
  ];
  return lines.join('\r\n');
}

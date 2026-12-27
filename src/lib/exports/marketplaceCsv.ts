import {normalizeLanguage} from '@/src/lib/scanning/language';
import type {InventoryItem} from '@/src/types/domain';

export type MarketplaceCsvExportFormat =
  | 'tcgplayer_mass_update'
  | 'mana_pool_portal'
  | 'mana_pool_app';

export type DetectedCsvImportFormat =
  | 'tcgplayer_mass_update'
  | 'mana_pool_portal'
  | 'mana_pool_app'
  | 'sortswift'
  | 'tcg_automate'
  | 'generic';

export interface CsvExportResult {
  format: MarketplaceCsvExportFormat;
  filename: string;
  csvText: string;
  rowCount: number;
  warnings: string[];
  reminder?: string;
}

export interface ParsedCsvImportRow {
  sku: string;
  tcgplayerId: string | null;
  category: string;
  title: string;
  setName: string;
  cardNumber: string;
  rarity: string;
  condition: string;
  finish: string;
  language: string;
  year: number | null;
  location: string;
  quantity: number;
  listPrice: number | null;
  costBasis: number;
}

export interface CsvImportValidationError {
  rowNumber: number;
  field: string;
  message: string;
}

export interface CsvImportParseResult {
  detectedFormat: DetectedCsvImportFormat;
  headers: string[];
  rows: ParsedCsvImportRow[];
  warnings: string[];
  validationErrors: CsvImportValidationError[];
  skippedCount: number;
}

function sanitizeTextCell(raw: string): string {
  const safe = raw.replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@]/.test(safe)) {
    return `'${safe}`;
  }
  return safe;
}

function escapeCsvCell(value: string | number): string {
  const str = typeof value === 'number' ? String(value) : sanitizeTextCell(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeCsv(headers: string[], rows: Array<Array<string | number>>): string {
  const lines = [
    headers.map((h) => escapeCsvCell(h)).join(','),
    ...rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')),
  ];
  return lines.join('\r\n');
}

function extractTcgplayerId(item: InventoryItem): string | null {
  if (item.tcgplayer_id && /^\d+$/.test(item.tcgplayer_id.trim())) {
    return item.tcgplayer_id.trim();
  }
  const match = item.notes?.match(/TCGPLAYER[:#\s-]*(\d+)/i);
  if (match?.[1]) {
    return match[1];
  }
  return null;
}

function enforceMinPrice(rawPrice: number, sku: string, warnings: string[]): string {
  const safe = Number.isFinite(rawPrice) ? rawPrice : 0;
  if (safe < 0.01) {
    warnings.push(`SKU ${sku} price $${safe.toFixed(2)} clamped to minimum $0.01.`);
    return '0.01';
  }
  return safe.toFixed(2);
}

export function exportTcgplayerMassUpdateCsv(
  items: InventoryItem[],
  options?: {includeProColumns?: boolean},
): CsvExportResult {
  const includePro = Boolean(options?.includeProColumns);
  const warnings: string[] = [];

  const headers = includePro
    ? [
        'TCGplayer Id',
        'Add to Quantity',
        'TCG Marketplace Price',
        'My Store Reserve Quantity',
        'My Store Price',
      ]
    : ['TCGplayer Id', 'Add to Quantity', 'TCG Marketplace Price'];

  const deduped = new Map<
    string,
    {
      tcgId: string;
      sku: string;
      quantity: number;
      price: number;
      reserveQty: number;
    }
  >();

  for (const item of items) {
    const tcgId = extractTcgplayerId(item);
    if (!tcgId) {
      warnings.push(`Skipped ${item.sku} (${item.title}): missing numeric TCGplayer Id.`);
      continue;
    }
    const existing = deduped.get(tcgId);
    if (existing) {
      warnings.push(
        `Deduplicated TCGplayer Id ${tcgId}: summed quantities from ${existing.sku} and ${item.sku}.`,
      );
      existing.quantity += Math.max(0, item.quantity);
      existing.price = Math.max(existing.price, item.list_price);
    } else {
      deduped.set(tcgId, {
        tcgId,
        sku: item.sku,
        quantity: Math.max(0, item.quantity),
        price: item.list_price,
        reserveQty: item.quantity > 2 ? 1 : 0,
      });
    }
  }

  const rows = Array.from(deduped.values()).map((entry) => {
    const priceStr = enforceMinPrice(entry.price, entry.sku, warnings);
    if (includePro) {
      return [entry.tcgId, entry.quantity, priceStr, entry.reserveQty, priceStr];
    }
    return [entry.tcgId, entry.quantity, priceStr];
  });

  return {
    format: 'tcgplayer_mass_update',
    filename: `deckledger-tcgplayer-mass-update-${new Date().toISOString().slice(0, 10)}.csv`,
    csvText: serializeCsv(headers, rows),
    rowCount: rows.length,
    warnings,
  };
}

export function exportManaPoolCsv(
  items: InventoryItem[],
  options: {
    mode: 'tcgplayer_portal' | 'tcgplayer_app';
    includeProColumns?: boolean;
  },
): CsvExportResult {
  const warnings: string[] = [];
  const reminder =
    'Important: When uploading to Mana Pool, choose "Replace existing quantities" to prevent overselling.';

  if (options.mode === 'tcgplayer_portal') {
    const includePro = Boolean(options.includeProColumns);
    const headers = includePro
      ? ['TCGPlayer Id', 'Total Quantity', 'TCG Marketplace Price', 'My Store Price']
      : ['TCGPlayer Id', 'Total Quantity', 'TCG Marketplace Price'];

    const mtgItems = items.filter((item) => item.category === 'Magic: The Gathering');
    const excludedCount = items.length - mtgItems.length;
    if (excludedCount > 0) {
      warnings.push(
        `Filtered out ${excludedCount} non-MTG item(s): Mana Pool tcgplayer_portal accepts Magic: The Gathering only.`,
      );
    }

    const deduped = new Map<string, {tcgId: string; sku: string; qty: number; price: number}>();
    for (const item of mtgItems) {
      const tcgId = extractTcgplayerId(item);
      if (!tcgId) {
        warnings.push(`Skipped ${item.sku} (${item.title}): missing numeric TCGPlayer Id.`);
        continue;
      }
      const existing = deduped.get(tcgId);
      if (existing) {
        warnings.push(`Deduplicated TCGPlayer Id ${tcgId}: combined ${existing.sku} and ${item.sku}.`);
        existing.qty += Math.max(0, item.quantity);
        existing.price = Math.max(existing.price, item.list_price);
      } else {
        deduped.set(tcgId, {
          tcgId,
          sku: item.sku,
          qty: Math.max(0, item.quantity),
          price: item.list_price,
        });
      }
    }

    const rows = Array.from(deduped.values()).map((entry) => {
      const priceStr = enforceMinPrice(entry.price, entry.sku, warnings);
      return includePro
        ? [entry.tcgId, entry.qty, priceStr, priceStr]
        : [entry.tcgId, entry.qty, priceStr];
    });

    return {
      format: 'mana_pool_portal',
      filename: `deckledger-manapool-portal-${new Date().toISOString().slice(0, 10)}.csv`,
      csvText: serializeCsv(headers, rows),
      rowCount: rows.length,
      warnings,
      reminder,
    };
  }

  // tcgplayer_app format: SKU, Quantity, Price Each
  const headers = ['SKU', 'Quantity', 'Price Each'];
  const dedupedBySku = new Map<string, {sku: string; qty: number; price: number}>();

  for (const item of items) {
    const skuKey = item.sku.trim();
    const existing = dedupedBySku.get(skuKey);
    if (existing) {
      warnings.push(`Deduplicated SKU ${skuKey}.`);
      existing.qty += Math.max(0, item.quantity);
      existing.price = Math.max(existing.price, item.list_price);
    } else {
      dedupedBySku.set(skuKey, {
        sku: skuKey,
        qty: Math.max(0, item.quantity),
        price: item.list_price,
      });
    }
  }

  const rows = Array.from(dedupedBySku.values()).map((entry) => [
    entry.sku,
    entry.qty,
    enforceMinPrice(entry.price, entry.sku, warnings),
  ]);

  return {
    format: 'mana_pool_app',
    filename: `deckledger-manapool-app-${new Date().toISOString().slice(0, 10)}.csv`,
    csvText: serializeCsv(headers, rows),
    rowCount: rows.length,
    warnings,
    reminder,
  };
}

export function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  const text = csvText.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell);
      currentCell = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim() !== ''));
}

export function detectCsvImportFormat(headers: string[]): DetectedCsvImportFormat {
  const normalized = headers.map((h) => h.trim().toLowerCase());
  const has = (name: string) => normalized.includes(name.toLowerCase());

  if (has('TCGplayer Id') && (has('Add to Quantity') || has('TCG Marketplace Price'))) {
    // Distinguish Mana Pool Portal (uses Total Quantity) vs TCGplayer Mass Update (uses Add to Quantity)
    if (has('Total Quantity')) {
      return 'mana_pool_portal';
    }
    return 'tcgplayer_mass_update';
  }
  if (has('SKU') && has('Quantity') && has('Price Each')) {
    return 'mana_pool_app';
  }
  if ((has('Card Name') || has('Name')) && has('Collector Number') && (has('Foil') || has('Finish'))) {
    return 'sortswift';
  }
  if (has('Product Name') && (has('Expansion') || has('Set')) && has('Market Price')) {
    return 'tcg_automate';
  }
  return 'generic';
}

function parseNullableMoney(raw: string | undefined): {
  value: number | null;
  invalid: boolean;
} {
  if (!raw || !raw.trim()) {
    return {value: null, invalid: false};
  }
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  if (!cleaned) {
    return {value: null, invalid: true};
  }
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {value: null, invalid: true};
  }
  return {value: parsed, invalid: false};
}

function parseMoney(raw: string | undefined): number {
  const {value} = parseNullableMoney(raw);
  return value ?? 0;
}

const VALID_IMPORT_CONDITIONS = new Set([
  'NM',
  'LP',
  'MP',
  'HP',
  'DMG',
  'NEAR MINT',
  'LIGHTLY PLAYED',
  'MODERATELY PLAYED',
  'HEAVILY PLAYED',
  'DAMAGED',
]);

export function parseMarketplaceCsvImport(csvText: string): CsvImportParseResult {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) {
    return {
      detectedFormat: 'generic',
      headers: matrix[0] ?? [],
      rows: [],
      warnings: ['CSV must include a header row and at least one data row.'],
      validationErrors: [],
      skippedCount: 0,
    };
  }

  const headers = matrix[0].map((h) => h.trim());
  const detectedFormat = detectCsvImportFormat(headers);
  const warnings: string[] = [];
  const validationErrors: CsvImportValidationError[] = [];
  const parsedRows: ParsedCsvImportRow[] = [];
  let skippedCount = 0;

  const indexMap = new Map<string, number>();
  headers.forEach((h, idx) => indexMap.set(h.toLowerCase(), idx));

  const getCell = (row: string[], ...candidates: string[]): string => {
    for (const name of candidates) {
      const idx = indexMap.get(name.toLowerCase());
      if (idx !== undefined && row[idx] !== undefined) {
        return row[idx].trim();
      }
    }
    return '';
  };

  for (let r = 1; r < matrix.length; r += 1) {
    const row = matrix[r];
    const rowNumber = r + 1;
    const tcgplayerId = getCell(row, 'TCGplayer Id', 'TCGPlayer Id') || null;
    const rawTitle = getCell(row, 'Title', 'Card Name', 'Product Name', 'Name');
    const rawSku = getCell(row, 'SKU', 'Product SKU');
    const rawQty = getCell(row, 'Total Quantity', 'Add to Quantity', 'Quantity', 'Qty');
    const rawPrice = getCell(
      row,
      'TCG Marketplace Price',
      'Price Each',
      'List Price',
      'Market Price',
      'Est. Market Price',
      'Price',
    );

    const parsedQty = rawQty ? Number.parseInt(rawQty, 10) : 1;
    if (rawQty && (!Number.isFinite(parsedQty) || parsedQty < 0)) {
      skippedCount += 1;
      const msg = `Row ${rowNumber}: Quantity "${rawQty}" is negative or invalid — use 0 or higher.`;
      validationErrors.push({rowNumber, field: 'Quantity', message: msg});
      warnings.push(msg);
      continue;
    }
    const quantity = Math.max(0, Number.isFinite(parsedQty) ? parsedQty : 1);

    const priceResult = parseNullableMoney(rawPrice);
    if (priceResult.invalid) {
      const msg = `Row ${rowNumber}: Price "${rawPrice}" is invalid — left blank as Needs Price.`;
      validationErrors.push({rowNumber, field: 'Price', message: msg});
      warnings.push(msg);
    }
    const listPrice = priceResult.value;
    const costBasis = parseMoney(getCell(row, 'Cost', 'Cost Basis', 'Purchase Cost'));
    const category =
      getCell(row, 'Category', 'Game') ||
      (detectedFormat === 'mana_pool_portal' ? 'Magic: The Gathering' : 'Pokémon');
    const setName = getCell(row, 'Set Name', 'Expansion', 'Set');
    const cardNumber = getCell(row, 'Card Number', 'Collector Number', 'Number');
    const rarity = getCell(row, 'Rarity');
    const rawCondition = getCell(row, 'Condition') || 'NM';
    if (!VALID_IMPORT_CONDITIONS.has(rawCondition.toUpperCase())) {
      skippedCount += 1;
      const msg = `Row ${rowNumber}: Condition "${rawCondition}" is unrecognized — use NM, LP, MP, HP, or DMG.`;
      validationErrors.push({rowNumber, field: 'Condition', message: msg});
      warnings.push(msg);
      continue;
    }
    const condition = rawCondition;

    const rawLang = getCell(row, 'Language', 'Lang');
    const language = rawLang ? normalizeLanguage(rawLang) : 'EN';
    if (rawLang && language === 'UNKNOWN') {
      skippedCount += 1;
      const msg = `Row ${rowNumber}: Language "${rawLang}" is unrecognized — use EN, JP, FR, DE, ES, KR, etc.`;
      validationErrors.push({rowNumber, field: 'Language', message: msg});
      warnings.push(msg);
      continue;
    }

    const rawYear = getCell(row, 'Year', 'Release Year');
    const parsedYear = rawYear ? Number.parseInt(rawYear, 10) : NaN;
    const year = Number.isFinite(parsedYear) && parsedYear >= 1990 ? parsedYear : null;
    const location = getCell(row, 'Location', 'Shelf Slot', 'Box');

    const rawFinish = getCell(row, 'Finish', 'Foil', 'Printing') || 'normal';
    const finish =
      rawFinish.toLowerCase() === 'true' || rawFinish.toLowerCase() === 'yes'
        ? 'holo'
        : rawFinish.toLowerCase() === 'false' || rawFinish.toLowerCase() === 'no'
          ? 'normal'
          : rawFinish;

    const title =
      rawTitle ||
      (tcgplayerId ? `TCGplayer #${tcgplayerId}` : rawSku ? `Imported ${rawSku}` : '');

    if (!title) {
      skippedCount += 1;
      warnings.push(`Row ${rowNumber} skipped: missing Title, SKU, and TCGplayer Id.`);
      continue;
    }

    const sku = rawSku || (tcgplayerId ? `TCG-${tcgplayerId}` : `IMP-${r}-${title.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`);

    parsedRows.push({
      sku,
      tcgplayerId,
      category,
      title,
      setName,
      cardNumber,
      rarity,
      condition,
      finish,
      language,
      year,
      location,
      quantity: quantity || 1,
      listPrice,
      costBasis,
    });
  }

  return {
    detectedFormat,
    headers,
    rows: parsedRows,
    warnings,
    validationErrors,
    skippedCount,
  };
}

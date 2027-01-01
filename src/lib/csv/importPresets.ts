import type {CsvColumnMapping, DeckLedgerImportField} from '@/src/lib/inventory/csvImporter';

export type ImportSourcePresetId =
  | 'sortswift'
  | 'carduploader'
  | 'tcgautomate'
  | 'tcgplayer'
  | 'manabox'
  | 'shopify'
  | 'custom';

export interface ImportSourcePreset {
  id: ImportSourcePresetId;
  label: string;
  description: string;
  /** Columns strongly associated with this exporter (higher weight). */
  distinctiveHeaders: string[];
  /** Common columns that still count as a smaller signature hit. */
  commonHeaders: string[];
  /** Field -> accepted header names (first listed is preferred). */
  mapping: Partial<Record<DeckLedgerImportField, string[]>>;
  defaultGame?: string;
}

export const IMPORT_SOURCE_PRESETS: Record<ImportSourcePresetId, ImportSourcePreset> = {
  sortswift: {
    id: 'sortswift',
    label: 'SortSwift',
    description: 'SortSwift stock export with bins, remarks, costs, and front scan URLs.',
    distinctiveHeaders: [
      'Remarks (Bin / Location)',
      'Remarks',
      'Bin Index',
      'Stock Item ID',
      'Front Image URL',
      'Market Value',
    ],
    commonHeaders: [
      'Card Name',
      'Name',
      'Set',
      'Number',
      'Rarity',
      'Game',
      'Condition',
      'Finish',
      'Foil',
      'Language',
      'Quantity',
      'SKU',
      'Cost',
      'Price',
      'Location',
      'Notes',
      'Comment',
      'Image URL',
    ],
    mapping: {
      title: ['Card Name', 'Name', 'Title'],
      set_name: ['Set', 'Set Name'],
      collector_number: ['Number', 'Card Number', 'Collector Number'],
      rarity: ['Rarity'],
      game: ['Game'],
      condition: ['Condition'],
      finish: ['Finish', 'Foil'],
      language: ['Language'],
      quantity: ['Quantity', 'Qty'],
      sku: ['SKU', 'Stock Item ID'],
      purchase_cost: ['Cost', 'Cost Basis'],
      list_price: ['Price', 'List Price'],
      market_price: ['Market Value', 'Market Price'],
      location_name: ['Remarks (Bin / Location)', 'Remarks', 'Location'],
      location_slot: ['Bin Index'],
      notes: ['Notes', 'Comment'],
      image_url: ['Front Image URL', 'Image URL'],
    },
  },
  carduploader: {
    id: 'carduploader',
    label: 'CardUploader',
    description: 'CardUploader export with batch/position picks, grades, and user SKUs.',
    distinctiveHeaders: [
      'Base Price',
      'User SKU',
      'Catalog SKU',
      'Batch',
      'Position',
      'Grade',
      'Grading Company',
    ],
    commonHeaders: [
      'Card Name',
      'Name',
      'Set',
      'Number',
      'Condition',
      'Finish',
      'Price',
      'SKU',
      'Quantity',
      'Image URL',
    ],
    mapping: {
      title: ['Card Name', 'Name', 'Title'],
      set_name: ['Set', 'Set Name'],
      collector_number: ['Number', 'Card Number', 'Collector Number'],
      condition: ['Condition'],
      finish: ['Finish', 'Foil'],
      grader: ['Grade', 'Grading Company', 'Grader'],
      grade: ['Grade', 'Grade Value'],
      list_price: ['Base Price', 'Price', 'List Price'],
      sku: ['User SKU', 'SKU', 'Catalog SKU'],
      quantity: ['Quantity', 'Qty'],
      location_name: ['Batch'],
      location_slot: ['Position'],
      image_url: ['Image URL', 'Image Src'],
      notes: ['Notes', 'Comment'],
    },
  },
  tcgautomate: {
    id: 'tcgautomate',
    label: 'TCG Automate',
    description: 'TCG Automate inventory export with bins, list prices, and costs.',
    distinctiveHeaders: ['Bin', 'Location', 'List Price', 'Market Price', 'Card Number', 'Cost'],
    commonHeaders: [
      'Card Name',
      'Title',
      'Set',
      'Set Name',
      'Number',
      'Game',
      'Language',
      'Rarity',
      'Condition',
      'Finish',
      'Grade',
      'Quantity',
      'Price',
      'SKU',
    ],
    mapping: {
      title: ['Card Name', 'Title', 'Name'],
      set_name: ['Set', 'Set Name'],
      collector_number: ['Card Number', 'Number', 'Collector Number'],
      game: ['Game'],
      language: ['Language'],
      rarity: ['Rarity'],
      condition: ['Condition'],
      finish: ['Finish', 'Foil'],
      grade: ['Grade'],
      quantity: ['Quantity', 'Qty'],
      market_price: ['Market Price'],
      list_price: ['List Price', 'Price'],
      purchase_cost: ['Cost', 'Cost Basis'],
      location_name: ['Bin', 'Location'],
      sku: ['SKU', 'User SKU'],
    },
  },
  tcgplayer: {
    id: 'tcgplayer',
    label: 'TCGplayer',
    description: 'TCGplayer Seller Portal inventory export.',
    distinctiveHeaders: [
      'TCGplayer Id',
      'Product Line',
      'TCG Marketplace Price',
      'TCG Market Price',
      'Total Quantity',
      'Add to Quantity',
    ],
    commonHeaders: [
      'Product Name',
      'Set Name',
      'Number',
      'Rarity',
      'Condition',
      'Language',
      'Photo URL',
    ],
    mapping: {
      tcgplayer_id: ['TCGplayer Id', 'TCGplayer ID'],
      game: ['Product Line', 'Game'],
      set_name: ['Set Name'],
      title: ['Product Name', 'Title', 'Name'],
      collector_number: ['Number', 'Card Number', 'Collector Number'],
      rarity: ['Rarity'],
      condition: ['Condition'],
      quantity: ['Total Quantity', 'Add to Quantity', 'Quantity'],
      quantity_delta: ['Add to Quantity'],
      list_price: ['TCG Marketplace Price', 'My Store Price', 'Price'],
      market_price: ['TCG Market Price', 'Market Price'],
      image_url: ['Photo URL', 'Image URL'],
      language: ['Language'],
    },
  },
  manabox: {
    id: 'manabox',
    label: 'ManaBox',
    description: 'ManaBox (MTG) collection export.',
    distinctiveHeaders: [
      'Collector number',
      'Set code',
      'Scryfall ID',
      'Purchase price',
      'Foil',
      'Name',
      'Set name',
    ],
    commonHeaders: ['Rarity', 'Quantity', 'Condition', 'Language'],
    mapping: {
      title: ['Name', 'Card Name'],
      set_name: ['Set name', 'Set'],
      set_code: ['Set code'],
      collector_number: ['Collector number', 'Collector Number', 'Number'],
      finish: ['Foil', 'Finish'],
      rarity: ['Rarity'],
      quantity: ['Quantity', 'Qty'],
      scryfall_id: ['Scryfall ID'],
      purchase_cost: ['Purchase price', 'Cost', 'Cost Basis'],
      condition: ['Condition'],
      language: ['Language'],
    },
    defaultGame: 'Magic: The Gathering',
  },
  shopify: {
    id: 'shopify',
    label: 'Shopify Products CSV',
    description: 'Shopify product export with variants, prices, costs, and image URLs.',
    distinctiveHeaders: [
      'Variant SKU',
      'Variant Price',
      'Variant Inventory Qty',
      'Cost per item',
      'Image Src',
      'Tags',
      'Variant Compare At Price',
    ],
    commonHeaders: ['Title', 'Type', 'Body (HTML)', 'Vendor'],
    mapping: {
      title: ['Title', 'Name', 'Card Name'],
      sku: ['Variant SKU', 'SKU'],
      list_price: ['Variant Price', 'Price'],
      purchase_cost: ['Cost per item', 'Cost'],
      quantity: ['Variant Inventory Qty', 'Quantity'],
      image_url: ['Image Src', 'Image URL'],
      notes: ['Tags', 'Type'],
      game: ['Type', 'Product Category'],
    },
  },
  custom: {
    id: 'custom',
    label: 'Custom / Spreadsheet',
    description: 'Generic spreadsheet with fuzzy column matching.',
    distinctiveHeaders: [],
    commonHeaders: [],
    mapping: {},
  },
};

const CUSTOM_SYNONYMS: Record<DeckLedgerImportField, string[]> = {
  title: ['title', 'card name', 'card', 'name', 'product name', 'product', 'item'],
  quantity: ['quantity', 'qty', 'count', 'stock', 'total quantity', 'inventory', 'amount'],
  game: ['game', 'category', 'product line', 'tcg', 'franchise', 'system'],
  set_name: ['set', 'set name', 'expansion', 'series', 'edition'],
  set_code: ['set code', 'code', 'abbreviation', 'set abbreviation'],
  collector_number: ['number', 'card number', 'collector number', 'collector no', 'card no', 'no', 'num'],
  rarity: ['rarity', 'rare', 'tier'],
  finish: ['finish', 'foil', 'holo', 'variant', 'printing', 'treatment'],
  condition: ['condition', 'grade condition', 'quality', 'cond'],
  language: ['language', 'lang', 'locale'],
  purchase_cost: ['cost', 'cost basis', 'paid', 'purchase price', 'purchase cost', 'buy price', 'buy cost'],
  currency: ['currency', 'curr'],
  market_price: ['market price', 'market value', 'market', 'tcg market price', 'value'],
  list_price: ['price', 'list price', 'sell price', 'sale price', 'base price', 'marketplace price', 'variant price'],
  quantity_delta: ['add to quantity', 'quantity delta', 'adjust quantity'],
  reserved_qty: ['reserve', 'reserved', 'reserved qty', 'hold'],
  store_price: ['store price', 'my store price', 'shop price'],
  image_url: ['image url', 'image', 'image src', 'photo url', 'photo', 'picture', 'front image url', 'img'],
  location_name: ['location', 'bin', 'shelf', 'box', 'remarks (bin / location)', 'remarks', 'storage', 'storage location', 'batch'],
  location_slot: ['bin index', 'slot', 'position', 'pick', 'location slot', 'bin slot', 'row'],
  sku: ['sku', 'stock item id', 'user sku', 'catalog sku', 'item sku', 'variant sku', 'external id', 'id'],
  deckledger_id: ['deckledger id', 'deck ledger id'],
  tcgplayer_id: ['tcgplayer id', 'tcgplayer product id', 'tcgplayerid', 'product id'],
  manabox_id: ['manabox id', 'manabox_id'],
  scryfall_id: ['scryfall id', 'scryfall_id'],
  notes: ['notes', 'note', 'comment', 'remarks', 'memo', 'tags', 'type'],
  graded: ['graded', 'is graded'],
  grader: ['grader', 'grading company', 'grading', 'company'],
  grade: ['grade', 'grade value', 'rating'],
  cert_number: ['cert number', 'cert', 'certification number', 'cert #'],
};

export function normalizeImportHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^\w\s()/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildMappingFromPreset(
  headers: string[],
  mapping: Partial<Record<DeckLedgerImportField, string[]>>,
): CsvColumnMapping {
  const byNorm = new Map<string, string>();
  for (const header of headers) {
    const norm = normalizeImportHeader(header);
    if (norm && !byNorm.has(norm)) byNorm.set(norm, header);
  }
  const result: CsvColumnMapping = {};
  for (const [field, candidates] of Object.entries(mapping) as Array<
    [DeckLedgerImportField, string[]]
  >) {
    for (const candidate of candidates) {
      const found = byNorm.get(normalizeImportHeader(candidate));
      if (found) {
        result[field] = found;
        break;
      }
    }
  }
  return result;
}

function buildCustomMapping(headers: string[]): CsvColumnMapping {
  const result: CsvColumnMapping = {};
  const usedHeaders = new Set<string>();
  const entries = Object.entries(CUSTOM_SYNONYMS) as Array<[DeckLedgerImportField, string[]]>;
  const normalizedHeaders = headers.map((h) => ({raw: h, norm: normalizeImportHeader(h)}));

  for (const [field, synonyms] of entries) {
    for (const synonym of synonyms) {
      const normSyn = normalizeImportHeader(synonym);
      const match =
        normalizedHeaders.find((h) => !usedHeaders.has(h.raw) && h.norm === normSyn) ??
        normalizedHeaders.find(
          (h) =>
            !usedHeaders.has(h.raw) &&
            (h.norm.includes(normSyn) || normSyn.includes(h.norm)) &&
            Math.min(h.norm.length, normSyn.length) >= 3,
        );
      if (match) {
        result[field] = match.raw;
        usedHeaders.add(match.raw);
        break;
      }
    }
  }
  return result;
}

function scorePreset(headers: string[], preset: ImportSourcePreset): number {
  const normHeaders = new Set(headers.map(normalizeImportHeader).filter(Boolean));
  let score = 0;
  for (const header of preset.distinctiveHeaders) {
    if (normHeaders.has(normalizeImportHeader(header))) score += 4;
  }
  for (const header of preset.commonHeaders) {
    if (normHeaders.has(normalizeImportHeader(header))) score += 1;
  }
  // A preset without a title-like column cannot identify the export.
  const titleCandidates = preset.mapping.title ?? [];
  const hasTitle = titleCandidates.some((candidate) =>
    normHeaders.has(normalizeImportHeader(candidate)),
  );
  if (!hasTitle) score = Math.max(0, score - 6);
  return score;
}

export interface ImportSourceDetection {
  presetId: ImportSourcePresetId;
  confidence: 'high' | 'medium' | 'low';
  suggestedMapping: CsvColumnMapping;
  unmappedHeaders: string[];
  matchedColumns: number;
  totalColumns: number;
}

export function detectImportSource(headers: string[]): ImportSourceDetection {
  const totalColumns = headers.length;
  let bestId: ImportSourcePresetId = 'custom';
  let bestScore = 0;

  for (const preset of Object.values(IMPORT_SOURCE_PRESETS)) {
    if (preset.id === 'custom') continue;
    const score = scorePreset(headers, preset);
    if (score > bestScore) {
      bestScore = score;
      bestId = preset.id;
    }
  }

  if (bestScore < 3) {
    const mapping = buildCustomMapping(headers);
    const mapped = new Set(Object.values(mapping).filter(Boolean) as string[]);
    return {
      presetId: 'custom',
      confidence: 'low',
      suggestedMapping: mapping,
      unmappedHeaders: headers.filter((h) => !mapped.has(h)),
      matchedColumns: mapped.size,
      totalColumns,
    };
  }

  const preset = IMPORT_SOURCE_PRESETS[bestId];
  const suggestedMapping = buildMappingFromPreset(headers, preset.mapping);
  const mapped = new Set(Object.values(suggestedMapping).filter(Boolean) as string[]);
  const confidence: ImportSourceDetection['confidence'] =
    bestScore >= 12 ? 'high' : bestScore >= 6 ? 'medium' : 'low';

  return {
    presetId: bestId,
    confidence,
    suggestedMapping,
    unmappedHeaders: headers.filter((h) => !mapped.has(h)),
    matchedColumns: mapped.size,
    totalColumns,
  };
}

export function buildSourceMapping(
  headers: string[],
  presetId: ImportSourcePresetId,
): CsvColumnMapping {
  if (presetId === 'custom') return buildCustomMapping(headers);
  return buildMappingFromPreset(headers, IMPORT_SOURCE_PRESETS[presetId].mapping);
}

export function getImportSourcePresetLabel(presetId: ImportSourcePresetId): string {
  return IMPORT_SOURCE_PRESETS[presetId]?.label ?? 'Custom / Spreadsheet';
}

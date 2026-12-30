import type {NormalizedFinish} from '../scanning/foil-detection';
import {normalizeUnionArenaRarity} from '../scanning/unionarenaReferences';

export interface TcgcsvCategoryConfig {
  categoryId: number;
  game: string;
  /** Case-insensitive aliases matched against TCGCSV category displayName / name */
  matchNames: string[];
  enabledByDefault: boolean;
}

/**
 * Configurable TCGCSV category -> DeckLedger game map.
 * Big 5 games are enabled by default; extra games can be toggled or passed via --categories=.
 */
export const TCGCSV_CATEGORY_CONFIGS: TcgcsvCategoryConfig[] = [
  {
    categoryId: 3,
    game: 'Pokémon',
    matchNames: ['pokemon', 'pokémon'],
    enabledByDefault: true,
  },
  {
    categoryId: 1,
    game: 'Magic: The Gathering',
    matchNames: ['magic', 'magic: the gathering'],
    enabledByDefault: true,
  },
  {
    categoryId: 2,
    game: 'Yu-Gi-Oh!',
    matchNames: ['yugioh', 'yu-gi-oh', 'yu-gi-oh!'],
    enabledByDefault: true,
  },
  {
    categoryId: 71,
    game: 'Disney Lorcana',
    matchNames: ['lorcana', 'lorcana tcg', 'disney lorcana'],
    enabledByDefault: true,
  },
  {
    categoryId: 68,
    game: 'One Piece',
    matchNames: ['one piece', 'one piece card game'],
    enabledByDefault: true,
  },
  {
    categoryId: 81,
    game: 'Union Arena',
    matchNames: ['union arena', 'union arena tcg'],
    enabledByDefault: true,
  },
  // Additional games ready to toggle on or sync via --categories=
  {
    categoryId: 79,
    game: 'Star Wars: Unlimited',
    matchNames: ['star wars: unlimited', 'star wars unlimited'],
    enabledByDefault: false,
  },
  {
    categoryId: 62,
    game: 'Flesh and Blood',
    matchNames: ['flesh and blood', 'flesh and blood tcg'],
    enabledByDefault: false,
  },
  {
    categoryId: 63,
    game: 'Digimon Card Game',
    matchNames: ['digimon', 'digimon card game'],
    enabledByDefault: false,
  },
  {
    categoryId: 80,
    game: 'Dragon Ball Super',
    matchNames: ['dragon ball super', 'dragon ball super: fusion world', 'fusion world'],
    enabledByDefault: false,
  },
  {
    categoryId: 85,
    game: 'Pokémon Japan',
    matchNames: ['pokemon japan', 'pokémon japan'],
    enabledByDefault: false,
  },
  {
    categoryId: 86,
    game: 'Gundam Card Game',
    matchNames: ['gundam', 'gundam card game'],
    enabledByDefault: true,
  },
  {
    categoryId: 74,
    game: 'Grand Archive',
    matchNames: ['grand archive', 'grand archive tcg'],
    enabledByDefault: true,
  },
  {
    categoryId: 24,
    game: 'Final Fantasy TCG',
    matchNames: ['final fantasy tcg', 'final fantasy', 'fftcg'],
    enabledByDefault: true,
  },
  {
    categoryId: 89,
    game: 'Riftbound',
    matchNames: ['riftbound'],
    enabledByDefault: false,
  },
  {
    categoryId: 93,
    game: 'Naruto',
    matchNames: ['naruto'],
    enabledByDefault: false,
  },
];

export const DEFAULT_TCGCSV_CATEGORY_IDS: number[] = TCGCSV_CATEGORY_CONFIGS.filter(
  (c) => c.enabledByDefault,
).map((c) => c.categoryId);

export interface TcgcsvCategory {
  categoryId: number;
  name: string;
  displayName?: string | null;
}

export interface TcgcsvGroup {
  groupId: number;
  name: string;
  abbreviation?: string | null;
  publishedOn?: string | null;
  categoryId?: number;
}

export interface TcgcsvExtendedDataItem {
  name?: string | null;
  displayName?: string | null;
  value?: string | number | null;
}

export interface TcgcsvProduct {
  productId: number;
  name: string;
  cleanName?: string | null;
  imageUrl?: string | null;
  categoryId?: number;
  groupId?: number;
  extendedData?: TcgcsvExtendedDataItem[] | null;
}

export interface TcgcsvPrice {
  productId: number;
  subTypeName?: string | null;
  marketPrice?: number | null;
  lowPrice?: number | null;
  midPrice?: number | null;
  highPrice?: number | null;
  directLowPrice?: number | null;
}

export interface ExtractedProductExtendedData {
  collectorNumber: string | null;
  rarity: string | null;
  cardType: string | null;
  productType: 'card' | 'sealed';
  isSealed: boolean;
}

export interface CardCatalogCacheRow {
  source: string;
  tcgplayer_product_id: number;
  category_id: number;
  group_id: number;
  game: string;
  card_name: string;
  set_name: string;
  set_code: string | null;
  collector_number: string | null;
  rarity: string | null;
  release_year: number | null;
  finish: NormalizedFinish;
  allowed_finishes: NormalizedFinish[];
  valid_finishes: string[];
  is_sealed: boolean;
  image_url: string | null;
  market_price_usd: number | null;
  low_price_usd: number | null;
  mid_price_usd: number | null;
  high_price_usd: number | null;
  direct_low_price_usd: number | null;
  metadata_updated_at: string;
  price_updated_at: string;
  updated_at: string;
}

const SEALED_TITLE_PATTERNS: RegExp[] = [
  /\bbooster\s+(box|pack|bundle|display|case|sleeve|sleeved)\b/i,
  /\belite\s+trainer\s+box\b/i,
  /\betb\b/i,
  /\bcollector\s+booster\b/i,
  /\bplay\s+booster\b/i,
  /\bdraft\s+booster\b/i,
  /\bset\s+booster\b/i,
  /\bdisplay\s+(box|case)\b/i,
  /\bsealed\s+(case|box|pack|deck|product)\b/i,
  /\bblister\s*(pack|case)?\b/i,
  /\b(starter|structure|theme|commander|precon|battle|league\s+battle|v\s+battle)\s+deck\b/i,
  /\bprerelease\s+(kit|pack|box)\b/i,
  /\bbuild\s*&\s*battle\s+(box|stadium|kit)\b/i,
  /\b(collection|premium\s+collection|ultra-premium\s+collection|special\s+collection|figure\s+collection)\s+box\b/i,
  /\b(gift\s+bundle|fat\s+pack|bundle\s+case|gift\s+box)\b/i,
  /\b(mini\s+tin|collector\s+chest|lunchbox|tin\s+display|poke\s*ball\s+tin|poké\s*ball\s+tin|\btin\b)\b/i,
  /\b(card\s+sleeves|deck\s+box|playmat|portfolio|binder|album|top\s*loader|dice\s+set)\b/i,
  /\b(box\s+set|case\s+of\s+\d+|lot\s+of\s+\d+|code\s+card)\b/i,
];

const NON_CARD_EXTENDED_KEYS = new Set(['upc', 'msrp']);
const CARD_INDICATOR_EXTENDED_KEYS = new Set([
  'number',
  'card number',
  'collector number',
  'card no',
  'rarity',
  'card type',
  'cardtype',
  'subtype',
  'subtypes',
  'stage',
  'hp',
  'mana cost',
  'attribute',
  'level',
  'attack',
  'defense',
  'inkable',
  'cost',
  'power',
  'color',
  'p',
  't',
]);

/**
 * Resolves a TCGCSV category object (or numeric categoryId) to its canonical DeckLedger game name.
 */
export function resolveCategoryGame(
  category: Pick<TcgcsvCategory, 'categoryId'> & {
    name?: string | null;
    displayName?: string | null;
  },
): string {
  const byId = TCGCSV_CATEGORY_CONFIGS.find((c) => c.categoryId === category.categoryId);
  if (byId) {
    return byId.game;
  }

  const candidateNames = [category.displayName, category.name]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase());

  for (const cfg of TCGCSV_CATEGORY_CONFIGS) {
    if (candidateNames.some((n) => cfg.matchNames.includes(n))) {
      return cfg.game;
    }
  }

  return (category.displayName || category.name || `Category ${category.categoryId}`).trim();
}

/**
 * Maps TCGCSV `subTypeName` values into DeckLedger's strict normalized finish enum:
 * 'normal' | 'holo' | 'reverse_holo' | 'etched' | 'unknown'.
 */
export function normalizeSubTypeToFinish(
  subTypeName: string | null | undefined,
): NormalizedFinish {
  const raw = (subTypeName ?? '').trim().toLowerCase();
  if (!raw) {
    return 'unknown';
  }

  // Etched variants (MTG Foil Etched / Etched Foil)
  if (raw.includes('etched')) {
    return 'etched';
  }

  // Reverse holo / pattern variants (Pokémon Reverse Holofoil, Poké Ball / Master Ball reverse)
  if (
    raw.includes('reverse') ||
    raw.includes('poke ball') ||
    raw.includes('poké ball') ||
    raw.includes('master ball')
  ) {
    return 'reverse_holo';
  }

  // Explicitly non-foil / normal printings
  if (
    raw === 'normal' ||
    raw === 'non-foil' ||
    raw === 'nonfoil' ||
    raw === 'regular' ||
    raw === 'standard' ||
    raw === 'unlimited' ||
    raw === '1st edition' ||
    raw === 'first edition' ||
    raw === 'limited' ||
    raw === 'shadowless' ||
    raw === 'unlimited edition'
  ) {
    return 'normal';
  }

  // Foil / Holofoil variants (Holofoil, Foil, Cold Foil, Rainbow Foil, Surge Foil, 1st Edition Holofoil, etc.)
  if (raw.includes('holo') || raw.includes('foil')) {
    return 'holo';
  }

  return 'unknown';
}

function cleanStringValue(val: string | number | null | undefined): string | null {
  if (val === null || val === undefined) {
    return null;
  }
  const str = String(val).trim();
  return str.length > 0 ? str : null;
}

/**
 * Extracts collector number, rarity, card type, and sealed-merchandise detection from a TCGCSV product.
 */
export function extractExtendedData(product: TcgcsvProduct): ExtractedProductExtendedData {
  const entries = Array.isArray(product.extendedData) ? product.extendedData : [];
  let collectorNumber: string | null = null;
  let rarity: string | null = null;
  let cardType: string | null = null;
  let hasCardIndicator = false;
  let hasNonCardOnlyKey = false;

  for (const item of entries) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const key = (item.name || item.displayName || '').trim().toLowerCase();
    const displayKey = (item.displayName || '').trim().toLowerCase();
    const value = cleanStringValue(item.value);

    if (NON_CARD_EXTENDED_KEYS.has(key) || NON_CARD_EXTENDED_KEYS.has(displayKey)) {
      hasNonCardOnlyKey = true;
    }
    if (CARD_INDICATOR_EXTENDED_KEYS.has(key) || CARD_INDICATOR_EXTENDED_KEYS.has(displayKey)) {
      if (value) {
        hasCardIndicator = true;
      }
    }

    if (
      !collectorNumber &&
      (key === 'number' ||
        key === 'card number' ||
        key === 'collector number' ||
        key === 'card no' ||
        displayKey === 'card number' ||
        displayKey === 'collector number' ||
        displayKey === 'number')
    ) {
      collectorNumber = value;
      continue;
    }

    if (!rarity && (key === 'rarity' || displayKey === 'rarity')) {
      rarity = value;
      continue;
    }

    if (
      !cardType &&
      (key === 'card type' ||
        key === 'cardtype' ||
        key === 'subtype' ||
        key === 'type' ||
        displayKey === 'card type' ||
        displayKey === 'type')
    ) {
      cardType = value;
    }
  }

  const title = (product.name || product.cleanName || '').trim();
  const titleLooksSealed = SEALED_TITLE_PATTERNS.some((pattern) => pattern.test(title));

  // Mark is_sealed = true only when extendedData lacks BOTH a card Number and a Rarity
  // AND the product title matches sealed indicators (or has non-card-only keys like UPC/MSRP),
  // so singles without numbers (promo tokens, sports cards) are not accidentally excluded.
  const lacksNumberAndRarity = !collectorNumber && !rarity;
  const isSealed = lacksNumberAndRarity && (titleLooksSealed || hasNonCardOnlyKey);

  return {
    collectorNumber,
    rarity,
    cardType,
    productType: isSealed ? 'sealed' : 'card',
    isSealed,
  };
}

function normalizeNullableUsdPrice(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value * 100) / 100;
}

function parseReleaseYear(publishedOn: string | null | undefined): number | null {
  if (!publishedOn) {
    return null;
  }
  const parsed = Date.parse(publishedOn);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  const year = new Date(parsed).getUTCFullYear();
  return year >= 1990 && year <= 2035 ? year : null;
}

function pickPreferredPrice(
  existing: TcgcsvPrice,
  incoming: TcgcsvPrice,
): TcgcsvPrice {
  const existingHasMarket =
    typeof existing.marketPrice === 'number' && Number.isFinite(existing.marketPrice);
  const incomingHasMarket =
    typeof incoming.marketPrice === 'number' && Number.isFinite(incoming.marketPrice);

  if (!existingHasMarket && incomingHasMarket) {
    return incoming;
  }
  if (existingHasMarket && !incomingHasMarket) {
    return existing;
  }
  // Prefer canonical "Normal" or "Holofoil" over edition-specific variants if both have market prices
  const existingName = (existing.subTypeName ?? '').toLowerCase();
  const incomingName = (incoming.subTypeName ?? '').toLowerCase();
  if (incomingName === 'normal' || incomingName === 'holofoil' || incomingName === 'foil') {
    return incoming;
  }
  if (existingName === 'normal' || existingName === 'holofoil' || existingName === 'foil') {
    return existing;
  }
  return existing;
}

export interface BuildCatalogRowsResult {
  rows: CardCatalogCacheRow[];
  cardsProcessed: number;
  sealedSkipped: number;
}

/**
 * Joins TCGCSV products and prices by `productId`, filters sealed merchandise (by default),
 * collects `allowed_finishes` across all price subTypes per product, and outputs upsert-ready rows.
 */
export function buildCatalogRows(
  game: string,
  group: TcgcsvGroup,
  products: TcgcsvProduct[],
  prices: TcgcsvPrice[],
  options?: {
    source?: string;
    categoryId?: number;
    includeSealed?: boolean;
    nowIso?: string;
  },
): BuildCatalogRowsResult {
  const source = options?.source ?? 'tcgcsv';
  const includeSealed = options?.includeSealed ?? false;
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const categoryId = options?.categoryId ?? group.categoryId ?? 0;
  const setCode = cleanStringValue(group.abbreviation)?.toUpperCase() ?? null;
  const releaseYear = parseReleaseYear(group.publishedOn);

  // Group all price records by productId
  const pricesByProductId = new Map<number, TcgcsvPrice[]>();
  for (const price of prices) {
    if (!price || typeof price.productId !== 'number') {
      continue;
    }
    const existing = pricesByProductId.get(price.productId);
    if (existing) {
      existing.push(price);
    } else {
      pricesByProductId.set(price.productId, [price]);
    }
  }

  const rows: CardCatalogCacheRow[] = [];
  let cardsProcessed = 0;
  let sealedSkipped = 0;

  for (const product of products) {
    if (!product || typeof product.productId !== 'number') {
      continue;
    }
    const ext = extractExtendedData(product);
    if (ext.isSealed && !includeSealed) {
      sealedSkipped += 1;
      continue;
    }

    cardsProcessed += 1;
    const isUnionArena = game.toLowerCase().includes('union arena') || categoryId === 81;
    const normalizedRarity = isUnionArena
      ? normalizeUnionArenaRarity(ext.rarity, product.name).canonicalRarity ?? ext.rarity
      : ext.rarity;
    const productPrices = pricesByProductId.get(product.productId) ?? [];

    // Collect distinct non-empty subTypeName values per productId for valid_finishes
    const validFinishesSet = new Set<string>();
    for (const p of productPrices) {
      const subType = cleanStringValue(p.subTypeName);
      if (subType) {
        validFinishesSet.add(subType);
      }
    }
    const validFinishes = Array.from(validFinishesSet);

    // Deduplicate per normalized finish so (source, tcgplayer_product_id, finish) is strictly unique
    const finishPriceMap = new Map<NormalizedFinish, TcgcsvPrice>();
    for (const p of productPrices) {
      const normalizedFinish = normalizeSubTypeToFinish(p.subTypeName);
      const prev = finishPriceMap.get(normalizedFinish);
      if (!prev) {
        finishPriceMap.set(normalizedFinish, p);
      } else {
        finishPriceMap.set(normalizedFinish, pickPreferredPrice(prev, p));
      }
    }

    // If a single card currently has no price rows at all, still emit one metadata-only row with null prices
    if (finishPriceMap.size === 0) {
      rows.push({
        source,
        tcgplayer_product_id: product.productId,
        category_id: product.categoryId ?? categoryId,
        group_id: product.groupId ?? group.groupId,
        game,
        card_name: product.name.trim(),
        set_name: group.name.trim(),
        set_code: setCode,
        collector_number: ext.collectorNumber,
        rarity: normalizedRarity,
        release_year: releaseYear,
        finish: 'unknown',
        allowed_finishes: [],
        valid_finishes: validFinishes,
        is_sealed: ext.isSealed,
        image_url: cleanStringValue(product.imageUrl),
        market_price_usd: null,
        low_price_usd: null,
        mid_price_usd: null,
        high_price_usd: null,
        direct_low_price_usd: null,
        metadata_updated_at: nowIso,
        price_updated_at: nowIso,
        updated_at: nowIso,
      });
      continue;
    }

    const finishesList = Array.from(finishPriceMap.keys());
    const knownFinishes = finishesList.filter((f) => f !== 'unknown');
    const allowedFinishes: NormalizedFinish[] =
      knownFinishes.length > 0 ? knownFinishes : finishesList;

    for (const [finish, price] of finishPriceMap.entries()) {
      rows.push({
        source,
        tcgplayer_product_id: product.productId,
        category_id: product.categoryId ?? categoryId,
        group_id: product.groupId ?? group.groupId,
        game,
        card_name: product.name.trim(),
        set_name: group.name.trim(),
        set_code: setCode,
        collector_number: ext.collectorNumber,
        rarity: normalizedRarity,
        release_year: releaseYear,
        finish,
        allowed_finishes: allowedFinishes,
        valid_finishes: validFinishes,
        is_sealed: ext.isSealed,
        image_url: cleanStringValue(product.imageUrl),
        market_price_usd: normalizeNullableUsdPrice(price.marketPrice),
        low_price_usd: normalizeNullableUsdPrice(price.lowPrice),
        mid_price_usd: normalizeNullableUsdPrice(price.midPrice),
        high_price_usd: normalizeNullableUsdPrice(price.highPrice),
        direct_low_price_usd: normalizeNullableUsdPrice(price.directLowPrice),
        metadata_updated_at: nowIso,
        price_updated_at: nowIso,
        updated_at: nowIso,
      });
    }
  }

  return {
    rows,
    cardsProcessed,
    sealedSkipped,
  };
}

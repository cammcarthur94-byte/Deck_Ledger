import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import {
  cleanCollectorNumber,
  stripTrailingCollectorNumber,
  stripTrailingSetCode,
} from '@/src/lib/inventory/normalize';
import type {CandidatePrinting} from '@/src/lib/scanning/classification';
import {getAllowedFinishes, normalizeFinish, type NormalizedFinish} from '@/src/lib/scanning/foil-detection';
import {normalizeLanguage} from '@/src/lib/scanning/language';
import {
  isDigitalSetForGame,
  resolvePrintingCandidates,
} from '@/src/lib/scanning/resolvePrintingCandidates';
import {parseUnionArenaCardCode} from '@/src/lib/scanning/unionarenaReferences';

export const CATALOG_METADATA_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const CATALOG_PRICE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface CatalogCardRecord {
  catalogId?: string | null;
  game: string;
  setCode: string;
  setName: string;
  collectorNumber: string;
  cardName: string;
  rarity: string;
  year: number | null;
  language?: string | null;
  imageUrl?: string | null;
  marketPrice: number | null;
  allowedFinishes: NormalizedFinish[];
  validFinishes?: string[];
  metadataUpdatedAt?: string | null;
  priceUpdatedAt?: string | null;
}

export interface CatalogLookupQuery {
  game: string | null;
  setCode: string | null;
  collectorNumber: string | null;
  cardName?: string | null;
  setName?: string | null;
  rarity?: string | null;
  language?: string | null;
}

export type CatalogMismatchReason =
  | 'not_found'
  | 'set_mismatch'
  | 'rarity_mismatch'
  | 'set_number_name_mismatch'
  | 'ambiguous_reprint'
  | 'language_mismatch'
  | 'unreadable_set_code';

export interface CatalogVerificationResult {
  matched: boolean;
  source: 'supabase_cache' | 'local_catalog' | 'live_catalog' | 'custom_lookup' | 'none';
  record: CatalogCardRecord | null;
  mismatchReason: CatalogMismatchReason | null;
  priceStale: boolean;
}

export type CatalogLookupFn = (
  query: CatalogLookupQuery,
) => Promise<CatalogCardRecord | null> | CatalogCardRecord | null;

export const LOCAL_REFERENCE_CATALOG: CatalogCardRecord[] = [
  {
    game: 'Pokémon',
    setCode: 'MEW',
    setName: 'Scarlet & Violet — 151',
    collectorNumber: '199/165',
    cardName: 'Charizard ex',
    rarity: 'Special Illustration Rare',
    year: 2023,
    marketPrice: 148.5,
    allowedFinishes: ['holo', 'etched'],
  },
  {
    game: 'Pokémon',
    setCode: 'PAL',
    setName: 'Paldea Evolved',
    collectorNumber: '203/193',
    cardName: 'Magikarp',
    rarity: 'Illustration Rare',
    year: 2023,
    marketPrice: 124.0,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'SVI',
    setName: 'Scarlet & Violet Base',
    collectorNumber: '025/198',
    cardName: 'Pikachu',
    rarity: 'Common',
    year: 2023,
    marketPrice: 0.45,
    allowedFinishes: ['normal', 'reverse_holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'MEW',
    setName: 'Scarlet & Violet — 151',
    collectorNumber: '151/165',
    cardName: 'Mew ex',
    rarity: 'Double Rare',
    year: 2023,
    marketPrice: 9.75,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'CRZ',
    setName: 'Crown Zenith: Galarian Gallery',
    collectorNumber: 'GG30/GG70',
    cardName: 'Pikachu',
    rarity: 'Illustration Rare',
    year: 2023,
    marketPrice: 12.5,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'GEN',
    setName: 'Generations: Radiant Collection',
    collectorNumber: 'RC29/RC32',
    cardName: 'Pikachu',
    rarity: 'Ultra Rare',
    year: 2016,
    marketPrice: 28.0,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'PGO',
    setName: 'Pokémon GO',
    collectorNumber: '016/078',
    cardName: 'Wartortle',
    rarity: 'Uncommon',
    year: 2022,
    marketPrice: 0.25,
    allowedFinishes: ['normal', 'reverse_holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'ME01',
    setName: 'Mega Evolution',
    collectorNumber: '003/132',
    cardName: 'Mega Venusaur ex',
    rarity: 'Double Rare',
    year: 2025,
    marketPrice: null,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'PFL',
    setName: 'Phantasmal Flames',
    collectorNumber: '013/094',
    cardName: 'Mega Charizard X ex',
    rarity: 'Double Rare',
    year: 2025,
    marketPrice: null,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'PRE',
    setName: 'Prismatic Evolutions',
    collectorNumber: '161/131',
    cardName: 'Umbreon ex SIR',
    rarity: 'Special Illustration Rare',
    year: 2025,
    marketPrice: 825.0,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Pokémon',
    setCode: '30C',
    setName: '30th Celebration',
    collectorNumber: '143/128',
    cardName: 'Kommo-o',
    rarity: 'Illustration Rare',
    year: 2026,
    marketPrice: null,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Pokémon',
    setCode: '30C',
    setName: '30th Celebration',
    collectorNumber: '024/128',
    cardName: 'Pikachu',
    rarity: 'Common',
    year: 2026,
    marketPrice: null,
    allowedFinishes: ['normal', 'reverse_holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'POR',
    setName: 'Perfect Order',
    collectorNumber: '096/088',
    cardName: 'Probopass',
    rarity: 'Illustration Rare',
    year: 2026,
    marketPrice: null,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Magic: The Gathering',
    setCode: 'MH3',
    setName: 'Modern Horizons 3',
    collectorNumber: '224',
    cardName: 'Ulamog, the Defiler',
    rarity: 'Mythic Rare',
    year: 2024,
    marketPrice: 42.5,
    allowedFinishes: ['normal', 'holo'],
  },
  {
    game: 'Magic: The Gathering',
    setCode: 'LTR',
    setName: 'The Lord of the Rings: Tales of Middle-earth',
    collectorNumber: '246',
    cardName: 'The One Ring',
    rarity: 'Mythic Rare',
    year: 2023,
    marketPrice: 82.0,
    allowedFinishes: ['normal', 'holo'],
  },
  {
    game: 'Magic: The Gathering',
    setCode: 'MH3',
    setName: 'Modern Horizons 3',
    collectorNumber: '029',
    cardName: 'Guide of Souls',
    rarity: 'Rare',
    year: 2024,
    marketPrice: 5.5,
    allowedFinishes: ['normal', 'holo'],
  },
  {
    game: 'Yu-Gi-Oh!',
    setCode: 'LOB',
    setName: 'Legend of Blue Eyes White Dragon',
    collectorNumber: 'LOB-EN001',
    cardName: 'Blue-Eyes White Dragon',
    rarity: 'Ultra Rare',
    year: 2002,
    marketPrice: 48.0,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Disney Lorcana',
    setCode: 'TFC',
    setName: 'The First Chapter',
    collectorNumber: '207/204',
    cardName: 'Elsa - Spirit of Winter',
    rarity: 'Enchanted',
    year: 2023,
    marketPrice: 685.0,
    allowedFinishes: ['holo'],
  },
  {
    game: 'One Piece',
    setCode: 'OP05',
    setName: 'Awakening of the New Era',
    collectorNumber: 'OP05-119',
    cardName: 'Monkey.D.Luffy',
    rarity: 'Secret Rare',
    year: 2023,
    marketPrice: 34.0,
    allowedFinishes: ['holo'],
  },
];

export interface ParsedCollectorNumber {
  collector_number: string | null;
  card_number_numerator: string | null;
  card_number_denominator: string | null;
}

/**
 * Parses a printed collector number (e.g. "232/091" or "054/165") into display string,
 * numerator, and optional denominator without ever stripping "/" into a combined integer.
 */
export function parseCollectorNumber(
  raw: string | null | undefined,
): ParsedCollectorNumber {
  const trimmed = (raw ?? '').trim().replace(/^#/, '');
  if (!trimmed) {
    return {
      collector_number: null,
      card_number_numerator: null,
      card_number_denominator: null,
    };
  }
  const uaParsed = parseUnionArenaCardCode(trimmed);
  if (uaParsed) {
    return {
      collector_number: uaParsed.canonicalCode,
      card_number_numerator: uaParsed.canonicalCode,
      card_number_denominator: null,
    };
  }
  const slashIdx = trimmed.indexOf('/');
  if (slashIdx > 0) {
    const numPart = trimmed.slice(0, slashIdx).trim();
    const denPart = trimmed.slice(slashIdx + 1).trim();
    return {
      collector_number: trimmed,
      card_number_numerator: numPart || null,
      card_number_denominator: denPart || null,
    };
  }
  return {
    collector_number: trimmed,
    card_number_numerator: trimmed,
    card_number_denominator: null,
  };
}

export function extractCardNumberNumerator(raw: string | null | undefined): string | null {
  return parseCollectorNumber(raw).card_number_numerator;
}

/**
 * Builds an internal SKU using ONLY `card_number_numerator` (e.g. "050" from "050/165")
 * so "/" is never stripped into a combined integer like "050165".
 */
export function generateSku(params: {
  setCode?: string | null;
  game?: string | null;
  collectorNumber?: string | null;
  idSuffix?: string | null;
}): string {
  const rawBase = (params.setCode || (params.game ?? 'TCG').slice(0, 3))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const skuBase = rawBase || 'TCG';
  const numerator = parseCollectorNumber(params.collectorNumber).card_number_numerator;
  const fallbackSuffix = (params.idSuffix ?? 'CARD').slice(0, 4).toUpperCase();
  const cardNum = (numerator || fallbackSuffix).replace(/[^A-Za-z0-9-]/g, '');
  return `${skuBase}-${cardNum}-${fallbackSuffix}`;
}

/**
 * Generates common OCR character-swap variants (O->0, I/l->1, S->5, B->8) for numeric positions
 * inside collector numbers/codes when matching against catalog records.
 */
export function generateNumericOcrVariants(raw: string | null | undefined): string[] {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) return [];
  const variants = new Set<string>([cleaned]);
  const fullNumericSwap = cleaned.replace(/[OoIlSB]/g, (ch) => {
    if (ch === 'O' || ch === 'o') return '0';
    if (ch === 'I' || ch === 'l') return '1';
    if (ch === 'S') return '5';
    if (ch === 'B') return '8';
    return ch;
  });
  variants.add(fullNumericSwap);
  return Array.from(variants);
}

function swapOcrDigits(segment: string): string {
  return segment.replace(/[OoIlSB]/g, (ch) => {
    if (ch === 'O' || ch === 'o') return '0';
    if (ch === 'I' || ch === 'l') return '1';
    if (ch === 'S') return '5';
    if (ch === 'B') return '8';
    return ch;
  });
}

/**
 * Normalizes OCR character swaps (O->0, I/l->1, S->5, B->8) in numeric positions
 * across MTG, Yu-Gi-Oh!, One Piece, Lorcana, DBS, Digimon, SWU, Riftbound, and Naruto codes
 * without corrupting leading alphabetic set prefixes (e.g., LOB-EN005, OP05-042, BT14-012).
 */
export function normalizeGameCodeOcrLookalikes(
  game: string | null | undefined,
  rawCode: string | null | undefined,
): string {
  const trimmed = (rawCode ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!trimmed) return '';
  const g = (game ?? '').toLowerCase();

  // Fraction collector numbers (Lorcana 123/204, SWU 001/252, Pokémon 054/165, Riftbound)
  if (trimmed.includes('/')) {
    const [left, right] = trimmed.split('/', 2);
    const leftPrefixMatch = left.match(/^([A-Z]{2,3})(\d.*)$/);
    const normLeft = leftPrefixMatch
      ? `${leftPrefixMatch[1]}${swapOcrDigits(leftPrefixMatch[2])}`
      : swapOcrDigits(left);
    return `${normLeft}/${swapOcrDigits(right ?? '')}`;
  }

  // Hyphenated codes: Yu-Gi-Oh! (LOB-EN0O5 -> LOB-EN005), One Piece (OP0S-042 -> OP05-042),
  // Digimon / DBS (BT14-0I2 -> BT14-012, FB01-00I -> FB01-001)
  if (trimmed.includes('-')) {
    const parts = trimmed.split('-');
    return parts
      .map((part, idx) => {
        if (idx === 0 && (g.includes('yugioh') || g.includes('yu-gi-oh'))) {
          // Keep Yu-Gi-Oh! set prefix letters intact (e.g., LOB, RA01)
          const prefixMatch = part.match(/^([A-Z]+)(.*)$/);
          return prefixMatch ? `${prefixMatch[1]}${swapOcrDigits(prefixMatch[2])}` : part;
        }
        // Preserve leading 2-3 letters (EN, OP, BT, FB, ST, EB) and normalize trailing numeric digits
        const alphaNumMatch = part.match(/^([A-Z]{1,4})([0-9OILSB]+)$/);
        if (alphaNumMatch) {
          return `${alphaNumMatch[1]}${swapOcrDigits(alphaNumMatch[2])}`;
        }
        return swapOcrDigits(part);
      })
      .join('-');
  }

  // Flesh and Blood / compact codes (WTR001, EVR045)
  const compactMatch = trimmed.match(/^([A-Z]{2,4})([0-9OILSB]{2,5})$/);
  if (compactMatch) {
    return `${compactMatch[1]}${swapOcrDigits(compactMatch[2])}`;
  }

  // Purely numeric or mostly numeric (MTG collector number 0I42 -> 0142)
  if (/^[0-9OILSB]+$/.test(trimmed)) {
    return swapOcrDigits(trimmed);
  }

  return trimmed;
}

/**
 * MTG set-symbol color -> rarity sanity check:
 * Black/White = Common, Silver = Uncommon, Gold = Rare, Orange/Red = Mythic Rare.
 */
export function validateMtgSymbolColorRarity(
  symbolDescription: string | null | undefined,
  rawRarity: string | null | undefined,
): {consistent: boolean; inferredRarity: string | null} {
  const desc = (symbolDescription ?? '').toLowerCase();
  let inferredRarity: string | null = null;
  if (/\b(orange|red|mythic)\b/.test(desc)) {
    inferredRarity = 'Mythic Rare';
  } else if (/\b(gold|yellow|rare)\b/.test(desc)) {
    inferredRarity = 'Rare';
  } else if (/\b(silver|grey|gray|uncommon)\b/.test(desc)) {
    inferredRarity = 'Uncommon';
  } else if (/\b(black|white|common)\b/.test(desc)) {
    inferredRarity = 'Common';
  }
  if (!inferredRarity) {
    return {consistent: true, inferredRarity: null};
  }
  const current = (rawRarity ?? '').trim().toLowerCase();
  if (!current) {
    return {consistent: true, inferredRarity};
  }
  const consistent =
    current.includes(inferredRarity.toLowerCase()) ||
    (inferredRarity === 'Mythic Rare' && current.includes('mythic'));
  return {consistent, inferredRarity};
}

export type DiagnosticCategory =
  | 'ocr_code_strip_read'
  | 'catalog_ambiguity'
  | 'finish_variant_tie'
  | 'none';

export function classifyScanDiagnosticCategory(
  reason: string | null | undefined,
): DiagnosticCategory {
  const r = (reason ?? '').toLowerCase();
  if (!r) return 'none';
  if (
    r.includes('unreadable') ||
    r.includes('missing_set') ||
    r.includes('placeholder') ||
    r.includes('out_of_bounds') ||
    r.includes('ocr')
  ) {
    return 'ocr_code_strip_read';
  }
  if (r.includes('finish') || r.includes('foil') || r.includes('variant')) {
    return 'finish_variant_tie';
  }
  return 'catalog_ambiguity';
}

const PLACEHOLDER_SET_CODES = new Set([
  'POK',
  'PKM',
  'MTG',
  'YGO',
  'MGM',
  'UNK',
  'UNKNOWN',
  'NONE',
  'NULL',
  'N/A',
  'NA',
  'TCG',
  'CARD',
]);

export function isPlaceholderSetCode(raw: string | null | undefined): boolean {
  const token = normalizeCodeToken(raw);
  if (!token || token.length < 2) return true;
  return PLACEHOLDER_SET_CODES.has(token);
}

export interface CatalogSanityCheckResult {
  passed: boolean;
  reason:
    | 'ok'
    | 'placeholder_set_code'
    | 'out_of_bounds_set_number'
    | 'unverified_non_english_guess';
  sanitizedSetCode: string | null;
  sanitizedLanguage: string;
  details?: string;
}

const POKEMON_SET_OFFICIAL_COUNTS: Record<string, number> = {
  SVI: 198,
  SV1: 198,
  PAL: 193,
  SV2: 193,
  OBF: 197,
  SV3: 197,
  MEW: 165,
  SV3PT5: 165,
  PAR: 182,
  SV4: 182,
  PAF: 91,
  SV4PT5: 91,
  TEF: 162,
  SV5: 162,
  TWM: 167,
  SV6: 167,
  SV6A: 64,
  SFA: 64,
  SV6PT5: 64,
  SCR: 142,
  SV7: 142,
  SSP: 191,
  SV8: 191,
  PRE: 131,
  SV8PT5: 131,
  JTG: 159,
  SV9: 159,
  DRI: 182,
  SV10: 182,
  MEG: 132,
  ME01: 132,
  PFL: 94,
  ME02: 94,
};

/**
 * Deterministic sanity check on Pass 1 extraction before trusting set_code or language:
 * 1. Reject placeholder/empty set codes (e.g. "POK", "UNK").
 * 2. Reject out-of-bounds set + collector number guesses (e.g. SV6A + #173 when not in catalog).
 * 3. Enforce language safety: do not accept JP solely from an AI set guess (e.g. SV6A) if no
 *    non-Latin text was actually confirmed.
 */
export function validateCatalogSanityCheck(params: {
  game: string | null;
  setCode: string | null;
  collectorNumber: string | null;
  language: string | null;
  languageConfidence?: number | null;
  hasNonLatinTextHint?: boolean;
  catalogMatch?: CatalogVerificationResult | null;
}): CatalogSanityCheckResult {
  const rawSet = normalizeCodeToken(params.setCode);
  const parsed = parseCollectorNumber(params.collectorNumber);
  const rawLang = normalizeLanguage(params.language);

  const isJpGuessOnly =
    rawLang === 'JP' &&
    params.hasNonLatinTextHint === false &&
    (!params.catalogMatch?.matched || params.catalogMatch.record?.language !== 'JP');
  const sanitizedLanguage =
    rawLang === 'UNKNOWN' || isJpGuessOnly ? 'EN' : rawLang;

  if (isPlaceholderSetCode(rawSet)) {
    return {
      passed: false,
      reason: 'placeholder_set_code',
      sanitizedSetCode: null,
      sanitizedLanguage,
      details: `Rejected placeholder or empty set code "${params.setCode ?? ''}".`,
    };
  }

  if (params.catalogMatch?.matched) {
    return {
      passed: true,
      reason: 'ok',
      sanitizedSetCode: params.catalogMatch.record?.setCode ?? rawSet,
      sanitizedLanguage:
        params.catalogMatch.record?.language
          ? normalizeLanguage(params.catalogMatch.record.language)
          : sanitizedLanguage,
    };
  }

  const numericNum = parsed.card_number_numerator
    ? Number.parseInt(parsed.card_number_numerator.replace(/[^\d]/g, ''), 10)
    : NaN;
  const officialCount = POKEMON_SET_OFFICIAL_COUNTS[rawSet];
  if (
    officialCount &&
    Number.isFinite(numericNum) &&
    numericNum > Math.ceil(officialCount * 1.65)
  ) {
    return {
      passed: false,
      reason: 'out_of_bounds_set_number',
      sanitizedSetCode: null,
      sanitizedLanguage,
      details: `Collector #${numericNum} exceeds plausible bounds for set ${rawSet} (${officialCount} official cards) and was not found in catalog.`,
    };
  }

  if (isJpGuessOnly) {
    return {
      passed: false,
      reason: 'unverified_non_english_guess',
      sanitizedSetCode: rawSet,
      sanitizedLanguage: 'EN',
      details: 'Defaulted language to EN because JP was inferred without non-Latin card text.',
    };
  }

  return {
    passed: true,
    reason: 'ok',
    sanitizedSetCode: rawSet,
    sanitizedLanguage,
  };
}

const SWSH_REGULATION_MARKS = new Set(['D', 'E', 'F']);
const SVI_PLUS_REGULATION_MARKS = new Set(['G', 'H', 'I']);
const SVI_PLUS_SET_CODES = new Set([
  'SVI', 'SV1', 'PAL', 'SV2', 'OBF', 'SV3', 'MEW', 'SV3PT5', 'PAR', 'SV4',
  'PAF', 'SV4PT5', 'TEF', 'SV5', 'TWM', 'SV6', 'SFA', 'SV6PT5', 'SCR', 'SV7',
  'SSP', 'SV8', 'PRE', 'SV8PT5', 'JTG', 'SV9', 'DRI', 'SV10', 'MEG', 'ME01',
  'PFL', 'ME02', 'ASC', 'ME03',
]);

export interface EraCrossCheckResult {
  passed: boolean;
  reason: 'ok' | 'regulation_mark_era_mismatch' | 'vintage_year_denominator_mismatch';
  suggestedSetCode?: string | null;
  details?: string;
}

/**
 * Deterministic cross-check for:
 * 1. Modern Pokémon regulation marks (D/E/F = SWSH vs G/H/I = SVI+).
 * 2. Vintage copyright year + collector denominator (e.g. Base 1999 /102 vs Base 2 2000 /130 vs XY Evolutions 2016 /108).
 */
export function validateEraAndReprintCrossCheck(params: {
  game: string | null;
  setCode: string | null;
  collectorNumber: string | null;
  releaseYear?: number | null;
  regulationMark?: string | null;
}): EraCrossCheckResult {
  const game = normalizeGameToken(params.game);
  if (!game.includes('pokemon')) {
    return {passed: true, reason: 'ok'};
  }

  const setCode = normalizeCodeToken(params.setCode);
  const reg = (params.regulationMark ?? '').trim().toUpperCase();
  if (reg && setCode) {
    if (SWSH_REGULATION_MARKS.has(reg) && SVI_PLUS_SET_CODES.has(setCode)) {
      return {
        passed: false,
        reason: 'regulation_mark_era_mismatch',
        suggestedSetCode: null,
        details: `Regulation mark "${reg}" (Sword & Shield era) conflicts with Scarlet & Violet+ set code "${setCode}".`,
      };
    }
    if (SVI_PLUS_REGULATION_MARKS.has(reg) && /^(SSH|RCL|DAA|CPA|VIV|BST|CRE|EVS|FST|BRS|ASR|LOR|SIT|CRZ)$/.test(setCode)) {
      return {
        passed: false,
        reason: 'regulation_mark_era_mismatch',
        suggestedSetCode: null,
        details: `Regulation mark "${reg}" (Scarlet & Violet+ era) conflicts with Sword & Shield set code "${setCode}".`,
      };
    }
  }

  const parsed = parseCollectorNumber(params.collectorNumber);
  const denom = parsed.card_number_denominator?.replace(/^0+(?=\d)/, '') ?? null;
  const year = params.releaseYear ?? null;

  if (setCode === 'BS' || setCode === 'BASE' || setCode === 'BS2' || setCode === 'EVO') {
    if ((denom === '130' || year === 2000) && setCode !== 'BS2') {
      return {
        passed: false,
        reason: 'vintage_year_denominator_mismatch',
        suggestedSetCode: 'BS2',
        details: `Copyright/denominator (${year ?? '?'}/${denom ?? '?'}) indicates Base Set 2 (BS2), not ${setCode}.`,
      };
    }
    if ((denom === '108' || year === 2016) && setCode !== 'EVO') {
      return {
        passed: false,
        reason: 'vintage_year_denominator_mismatch',
        suggestedSetCode: 'EVO',
        details: `Copyright/denominator (${year ?? '?'}/${denom ?? '?'}) indicates XY Evolutions (EVO), not ${setCode}.`,
      };
    }
    if (denom === '102' && year === 1999 && setCode !== 'BS' && setCode !== 'BASE') {
      return {
        passed: false,
        reason: 'vintage_year_denominator_mismatch',
        suggestedSetCode: 'BS',
        details: `Copyright/denominator (1999/102) indicates Base Set, not ${setCode}.`,
      };
    }
  }

  return {passed: true, reason: 'ok'};
}

/**
 * Short-circuits Pass 2 when `cardName + collectorNumber` uniquely identifies
 * exactly 1 official catalog printing (even if `setCode` was misread or blank).
 */
export async function findUniqueCatalogMatchByNameAndNumber(params: {
  game: string | null;
  cardName: string | null;
  collectorNumber: string | null;
  supabase?: SupabaseClient | null;
}): Promise<CatalogCardRecord | null> {
  const targetName = stripTrailingCollectorNumber(params.cardName);
  const targetNum = normalizeCollectorNumber(cleanCollectorNumber(params.collectorNumber));
  if (!targetName || !targetNum) return null;
  const targetGame = normalizeGameToken(params.game);

  const matches: CatalogCardRecord[] = [];
  const seen = new Set<string>();
  const addMatch = (rec: CatalogCardRecord) => {
    const key = [
      normalizeCodeToken(rec.setCode),
      normalizeCollectorNumber(rec.collectorNumber),
      (rec.rarity ?? '').trim().toUpperCase(),
      (rec.allowedFinishes ?? []).join(','),
      (rec.setName ?? '').trim().toLowerCase(),
    ].join(':');
    if (seen.has(key)) return;
    seen.add(key);
    matches.push(rec);
  };

  for (const entry of LOCAL_REFERENCE_CATALOG) {
    if (targetGame && normalizeGameToken(entry.game) !== targetGame) continue;
    if (!cardNamesFuzzyMatch(targetName, entry.cardName)) continue;
    if (!collectorNumbersMatch(targetNum, entry.collectorNumber)) continue;
    addMatch(entry);
  }

  if (params.supabase && matches.length <= 1) {
    try {
      let query = params.supabase
        .from('card_catalog_cache')
        .select(
          'game, set_code, set_name, collector_number, card_name, rarity, release_year, finish, language, catalog_image_url, market_price_usd, allowed_finishes, valid_finishes, is_sealed, metadata_updated_at, price_updated_at',
        )
        .eq('is_sealed', false)
        .eq('collector_number', targetNum)
        .limit(5);
      if (params.game?.trim()) {
        query = query.eq('game', params.game.trim());
      }
      const {data} = await query;
      if (Array.isArray(data)) {
        for (const row of data as Array<Record<string, unknown>>) {
          if (row.is_sealed === true) continue;
          const rowName = typeof row.card_name === 'string' ? row.card_name : '';
          if (!cardNamesFuzzyMatch(targetName, rowName)) continue;
          const rawValidFinishes = Array.isArray(row.valid_finishes)
            ? row.valid_finishes.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            : [];
          const normalizedFromValid = rawValidFinishes
            .map((v) => normalizeFinish(v))
            .filter((f): f is NormalizedFinish => f !== 'unknown');
          const allowedFinishes =
            Array.isArray(row.allowed_finishes) && row.allowed_finishes.length > 0
              ? (row.allowed_finishes as NormalizedFinish[])
              : normalizedFromValid.length > 0
                ? Array.from(new Set(normalizedFromValid))
                : ['normal' as NormalizedFinish];
          addMatch({
            game: typeof row.game === 'string' ? row.game : params.game || 'Trading Cards',
            setCode: typeof row.set_code === 'string' ? row.set_code : '',
            setName: typeof row.set_name === 'string' ? row.set_name : '',
            collectorNumber:
              typeof row.collector_number === 'string' ? row.collector_number : targetNum,
            cardName: rowName,
            rarity: typeof row.rarity === 'string' ? row.rarity : 'Unknown',
            year: typeof row.release_year === 'number' ? row.release_year : null,
            language: typeof row.language === 'string' ? row.language : 'EN',
            imageUrl: typeof row.catalog_image_url === 'string' ? row.catalog_image_url : null,
            marketPrice:
              typeof row.market_price_usd === 'number' ? row.market_price_usd : null,
            allowedFinishes,
            validFinishes: rawValidFinishes.length > 0 ? rawValidFinishes : undefined,
          });
        }
      }
    } catch {
      // Non-fatal
    }
  }

  return matches.length === 1 ? matches[0] : null;
}

const POKEMON_PRINTED_TO_TCGDEX_SET: Record<string, string> = {
  SVI: 'sv01',
  SV1: 'sv01',
  PAL: 'sv02',
  SV2: 'sv02',
  OBF: 'sv03',
  SV3: 'sv03',
  MEW: 'sv03.5',
  SV3PT5: 'sv03.5',
  PAR: 'sv04',
  SV4: 'sv04',
  PAF: 'sv04.5',
  SV4PT5: 'sv04.5',
  TEF: 'sv05',
  SV5: 'sv05',
  TWM: 'sv06',
  SV6: 'sv06',
  SFA: 'sv06.5',
  SV6PT5: 'sv06.5',
  SCR: 'sv07',
  SV7: 'sv07',
  SSP: 'sv08',
  SV8: 'sv08',
  PRE: 'sv08.5',
  SV8PT5: 'sv08.5',
  JTG: 'sv09',
  SV9: 'sv09',
  DRI: 'sv10',
  SV10: 'sv10',
  MEG: 'me01',
  ME01: 'me01',
  PFL: 'me02',
  ME02: 'me02',
  ASC: 'me03',
  ME03: 'me03',
  SVP: 'svp',
  PRSV: 'svp',
  PGO: 'swsh10.5',
  SHF: 'swsh4.5',
  HIF: 'sm115',
  GEN: 'g1',
  LTR: 'bw11',
  CRZ: 'swsh12.5',
  SIT: 'swsh12',
  LOR: 'swsh11',
  ASR: 'swsh10',
  BRS: 'swsh9',
  FST: 'swsh8',
  CEL: 'cel25',
  EVS: 'swsh7',
  CRE: 'swsh6',
  BST: 'swsh5',
  VIV: 'swsh4',
  CPA: 'swsh3.5',
  DAA: 'swsh3',
  RCL: 'swsh2',
  SSH: 'swsh1',
};

export const POKEMON_SET_NAME_BY_CODE: Record<string, string> = {
  SVI: 'Scarlet & Violet',
  PAL: 'Paldea Evolved',
  OBF: 'Obsidian Flames',
  MEW: 'Scarlet & Violet — 151',
  PAR: 'Paradox Rift',
  PAF: 'Paldean Fates',
  TEF: 'Temporal Forces',
  TWM: 'Twilight Masquerade',
  SFA: 'Shrouded Fable',
  SCR: 'Stellar Crown',
  SSP: 'Surging Sparks',
  PRE: 'Prismatic Evolutions',
  JTG: 'Journey Together',
  DRI: 'Destined Rivals',
  MEG: 'Mega Evolution',
  ME01: 'Mega Evolution',
  PFL: 'Phantasmal Flames',
  ME02: 'Phantasmal Flames',
  ASC: 'Ascended Heroes',
  ME03: 'Ascended Heroes',
  PGO: 'Pokémon GO',
  CRZ: 'Crown Zenith',
  SHF: 'Shining Fates',
  HIF: 'Hidden Fates',
  GEN: 'Generations',
  LTR: 'Legendary Treasures',
};

export function resolvePokemonSetDisplayName(
  rawSetCode: string | null | undefined,
): string | null {
  const cleaned = normalizeCodeToken(rawSetCode);
  if (!cleaned) return null;
  return POKEMON_SET_NAME_BY_CODE[cleaned] ?? null;
}

export function resolvePokemonTcgdexSetId(rawSetCode: string | null | undefined): string | null {
  const cleaned = normalizeCodeToken(rawSetCode);
  if (!cleaned) return null;
  if (POKEMON_PRINTED_TO_TCGDEX_SET[cleaned]) {
    return POKEMON_PRINTED_TO_TCGDEX_SET[cleaned];
  }
  return cleaned.toLowerCase();
}

export function normalizeCodeToken(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function normalizeCollectorNumber(raw: string | null | undefined): string {
  const cleaned = normalizeCodeToken(raw);
  if (!cleaned) {
    return '';
  }
  const slashIdx = cleaned.indexOf('/');
  if (slashIdx > 0) {
    const left = cleaned.slice(0, slashIdx).replace(/^0+(?=\d)/, '');
    const right = cleaned.slice(slashIdx + 1).replace(/^0+(?=\d)/, '');
    return `${left}/${right}`;
  }
  return cleaned.replace(/^0+(?=\d)/, '');
}

function collectorNumbersMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeCollectorNumber(a);
  const nb = normalizeCollectorNumber(b);
  if (!na || !nb) {
    return false;
  }
  if (na === nb) {
    return true;
  }
  // Allow matching "199" against "199/165"
  const leftA = na.split('/')[0];
  const leftB = nb.split('/')[0];
  return Boolean(leftA && leftB && leftA === leftB && (na.includes('/') !== nb.includes('/')));
}

function normalizeGameToken(game: string | null | undefined): string {
  return (game ?? '')
    .trim()
    .toLowerCase()
    .replace(/é/g, 'e');
}

function isRarityCompatible(
  extractedRarity: string | null | undefined,
  catalogRarity: string | null | undefined,
): boolean {
  const ext = (extractedRarity ?? '').trim().toLowerCase();
  const cat = (catalogRarity ?? '').trim().toLowerCase();
  if (!ext || !cat) {
    return true;
  }
  if (ext === cat || cat.includes(ext) || ext.includes(cat)) {
    return true;
  }
  // Treat common abbreviations as compatible
  const aliasMap: Record<string, string[]> = {
    common: ['c'],
    uncommon: ['uc', 'u'],
    rare: ['r'],
    'mythic rare': ['mythic', 'm'],
    'super rare': ['sr'],
    'secret rare': ['sec', 'scr'],
    'ultra rare': ['ur'],
    'special illustration rare': ['sir'],
    'illustration rare': ['ir'],
    'double rare': ['rr'],
  };
  for (const [canonical, aliases] of Object.entries(aliasMap)) {
    const all = [canonical, ...aliases];
    if (all.includes(ext) && all.includes(cat)) {
      return true;
    }
  }
  return false;
}

function isSetNameCompatible(
  extractedSetName: string | null | undefined,
  catalogSetName: string | null | undefined,
): boolean {
  const ext = (extractedSetName ?? '').trim().toLowerCase();
  const cat = (catalogSetName ?? '').trim().toLowerCase();
  if (!ext || !cat) {
    return true;
  }
  if (ext === cat || cat.includes(ext) || ext.includes(cat)) {
    return true;
  }
  const extTokens = ext.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  const catTokens = new Set(cat.split(/[^a-z0-9]+/).filter((t) => t.length >= 3));
  if (extTokens.length === 0 || catTokens.size === 0) {
    return true;
  }
  return extTokens.some((tok) => catTokens.has(tok));
}

function normalizeNameTokens(raw: string | null | undefined): string[] {
  const cleaned = (raw ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  return cleaned.split(' ').filter((t) => t.length >= 2);
}

export function cardNamesFuzzyMatch(
  extractedName: string | null | undefined,
  catalogName: string | null | undefined,
): boolean {
  const extTokens = normalizeNameTokens(extractedName);
  const catTokens = normalizeNameTokens(catalogName);
  if (extTokens.length === 0 || catTokens.length === 0) {
    return true;
  }
  const extJoined = extTokens.join(' ');
  const catJoined = catTokens.join(' ');
  if (extJoined === catJoined || extJoined.includes(catJoined) || catJoined.includes(extJoined)) {
    return true;
  }
  const catSet = new Set(catTokens);
  const overlap = extTokens.filter((t) => catSet.has(t)).length;
  const minLen = Math.min(extTokens.length, catTokens.length);
  return overlap >= Math.max(1, Math.ceil(minLen * 0.6));
}

function isFresh(isoTimestamp: string | null | undefined, ttlMs: number, nowMs: number): boolean {
  if (!isoTimestamp) {
    return true;
  }
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) {
    return true;
  }
  return nowMs - ts <= ttlMs;
}

function canonicalizeSetCodeForLookup(rawSetCode: string | null | undefined): string {
  const token = normalizeCodeToken(rawSetCode);
  if (token === 'C864') return '30C';
  return token;
}

function lookupLocalCatalog(query: CatalogLookupQuery): CatalogCardRecord | null {
  const targetGame = normalizeGameToken(query.game);
  const targetSet = canonicalizeSetCodeForLookup(query.setCode);
  const targetNum = normalizeCollectorNumber(cleanCollectorNumber(query.collectorNumber));
  const queryLang = query.language ? normalizeLanguage(query.language) : null;

  if (!targetSet || !targetNum) {
    return null;
  }

  for (const entry of LOCAL_REFERENCE_CATALOG) {
    if (targetGame && normalizeGameToken(entry.game) !== targetGame) {
      continue;
    }
    if (normalizeCodeToken(entry.setCode) !== targetSet) {
      continue;
    }
    if (!collectorNumbersMatch(entry.collectorNumber, targetNum)) {
      continue;
    }
    const entryLang = normalizeLanguage(entry.language ?? 'EN');
    if (queryLang && queryLang !== 'UNKNOWN' && entryLang !== queryLang) {
      continue;
    }
    return entry;
  }
  return null;
}

async function lookupSupabaseCatalogCache(
  query: CatalogLookupQuery,
  nowMs: number,
): Promise<{record: CatalogCardRecord | null; priceStale: boolean}> {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const targetGame = query.game?.trim();
  const targetSet = canonicalizeSetCodeForLookup(query.setCode);
  const targetNum = normalizeCollectorNumber(cleanCollectorNumber(query.collectorNumber));
  const _cleanedSetName = stripTrailingSetCode(query.setName);
  void _cleanedSetName;
  const queryLang = query.language ? normalizeLanguage(query.language) : null;

  if (!supabaseUrl || !serviceRoleKey || !targetGame || !targetSet || !targetNum) {
    return {record: null, priceStale: false};
  }

  try {
    const client = createClient(supabaseUrl, serviceRoleKey, {
      auth: {persistSession: false, autoRefreshToken: false},
    });
    let sbQuery = client
      .from('card_catalog_cache')
      .select(
        'game, set_code, set_name, collector_number, card_name, rarity, release_year, finish, language, catalog_image_url, market_price_usd, allowed_finishes, valid_finishes, is_sealed, metadata_updated_at, price_updated_at',
      )
      .eq('is_sealed', false)
      .eq('game', targetGame)
      .eq('set_code', targetSet)
      .eq('collector_number', targetNum);

    if (queryLang && queryLang !== 'UNKNOWN') {
      sbQuery = sbQuery.eq('language', queryLang);
    }

    const {data, error} = await sbQuery.limit(10);

    if (error || !data || data.length === 0) {
      return {record: null, priceStale: false};
    }

    type CacheRow = {
      game: string;
      set_code: string | null;
      set_name: string;
      collector_number: string | null;
      card_name: string;
      rarity: string | null;
      release_year: number | null;
      finish: string | null;
      language: string | null;
      catalog_image_url: string | null;
      market_price_usd: number | null;
      allowed_finishes: string[] | null;
      valid_finishes: string[] | null;
      is_sealed?: boolean | null;
      metadata_updated_at: string | null;
      price_updated_at: string | null;
    };

    const rows = (data as CacheRow[]).filter((r) => r.is_sealed !== true);
    if (rows.length === 0) {
      return {record: null, priceStale: false};
    }
    // Prefer a row with a non-null USD market price (preferring normal/holo over unknown)
    const sortedRows = [...rows].sort((a, b) => {
      const aHasPrice = a.market_price_usd !== null && a.market_price_usd !== undefined ? 1 : 0;
      const bHasPrice = b.market_price_usd !== null && b.market_price_usd !== undefined ? 1 : 0;
      if (aHasPrice !== bHasPrice) {
        return bHasPrice - aHasPrice;
      }
      const rank = (f: string | null) => (f === 'normal' ? 0 : f === 'holo' ? 1 : f === 'reverse_holo' ? 2 : 3);
      return rank(a.finish) - rank(b.finish);
    });

    const row = sortedRows[0];

    // Enforce 7-day metadata TTL
    if (!isFresh(row.metadata_updated_at, CATALOG_METADATA_TTL_MS, nowMs)) {
      return {record: null, priceStale: true};
    }

    const priceFresh = isFresh(row.price_updated_at, CATALOG_PRICE_TTL_MS, nowMs);

    const rawValidFinishes = Array.from(
      new Set(
        rows.flatMap((r) => r.valid_finishes ?? []).filter((v) => typeof v === 'string' && v.trim().length > 0),
      ),
    );

    const combinedFinishes = Array.from(
      new Set<NormalizedFinish>(
        rows.flatMap((r) => {
          const fromValid = (r.valid_finishes ?? []).map((v) => normalizeFinish(v));
          const fromArray = (r.allowed_finishes ?? []) as NormalizedFinish[];
          const fromFinish = r.finish ? [normalizeFinish(r.finish)] : [];
          return [...fromValid, ...fromArray, ...fromFinish];
        }),
      ),
    ).filter((f) => f !== 'unknown');

    return {
      record: {
        game: row.game,
        setCode: row.set_code ?? targetSet,
        setName: row.set_name,
        collectorNumber: row.collector_number ?? targetNum,
        cardName: row.card_name,
        rarity: row.rarity ?? '',
        year: row.release_year,
        language: row.language ?? 'EN',
        imageUrl: row.catalog_image_url ?? null,
        marketPrice: priceFresh && row.market_price_usd !== null ? Number(row.market_price_usd) : null,
        allowedFinishes:
          combinedFinishes.length > 0
            ? combinedFinishes
            : ((row.allowed_finishes ?? []) as NormalizedFinish[]),
        validFinishes: rawValidFinishes.length > 0 ? rawValidFinishes : undefined,
        metadataUpdatedAt: row.metadata_updated_at,
        priceUpdatedAt: row.price_updated_at,
      },
      priceStale: !priceFresh,
    };
  } catch {
    // Gracefully fall back to local catalog if Supabase cache table is unreachable
    return {record: null, priceStale: false};
  }
}

/**
 * Routes alpha-prefixed Pokémon sub-set collector numbers (GG, TG, RC, SV, SH)
 * to their matching TCGdex set IDs even when setCode is missing or generic.
 */
export function inferAlphaSubsetTargets(
  collectorNumber: string | null | undefined,
  rawSetCode?: string | null,
): Array<{tcgdexSetId: string; setCode: string; subsetLabel?: string}> {
  const num = normalizeCollectorNumber(collectorNumber).split('/')[0] ?? '';
  const upper = num.toUpperCase();
  const explicit = resolvePokemonTcgdexSetId(rawSetCode);
  const targets: Array<{tcgdexSetId: string; setCode: string; subsetLabel?: string}> = [];

  if (/^GG\d+/.test(upper)) {
    targets.push({tcgdexSetId: 'swsh12.5', setCode: 'CRZ', subsetLabel: 'Crown Zenith: Galarian Gallery'});
  } else if (/^RC\d+/.test(upper)) {
    targets.push({tcgdexSetId: 'g1', setCode: 'GEN', subsetLabel: 'Generations: Radiant Collection'});
    targets.push({tcgdexSetId: 'bw11', setCode: 'LTR', subsetLabel: 'Legendary Treasures: Radiant Collection'});
  } else if (/^TG\d+/.test(upper)) {
    if (explicit && ['swsh9', 'swsh10', 'swsh11', 'swsh12'].includes(explicit)) {
      targets.push({tcgdexSetId: explicit, setCode: (rawSetCode ?? '').toUpperCase()});
    }
    targets.push(
      {tcgdexSetId: 'swsh12', setCode: 'SIT', subsetLabel: 'Silver Tempest: Trainer Gallery'},
      {tcgdexSetId: 'swsh11', setCode: 'LOR', subsetLabel: 'Lost Origin: Trainer Gallery'},
      {tcgdexSetId: 'swsh10', setCode: 'ASR', subsetLabel: 'Astral Radiance: Trainer Gallery'},
      {tcgdexSetId: 'swsh9', setCode: 'BRS', subsetLabel: 'Brilliant Stars: Trainer Gallery'},
    );
  } else if (/^SV\d+/.test(upper)) {
    targets.push({tcgdexSetId: 'swsh4.5', setCode: 'SHF', subsetLabel: 'Shining Fates: Shiny Vault'});
    targets.push({tcgdexSetId: 'sm115', setCode: 'HIF', subsetLabel: 'Hidden Fates: Shiny Vault'});
  } else if (/^SH\d+/.test(upper)) {
    targets.push(
      {tcgdexSetId: 'dp7', setCode: 'SF'},
      {tcgdexSetId: 'pl3', setCode: 'SV'},
      {tcgdexSetId: 'pl4', setCode: 'AR'},
    );
  }
  return targets;
}

async function lookupLiveFreeCatalog(
  query: CatalogLookupQuery,
  nowMs: number,
): Promise<CatalogCardRecord | null> {
  if (typeof fetch !== 'function') return null;
  const game = normalizeGameToken(query.game);
  const rawSet = query.setCode?.trim();
  const numerator = extractCardNumberNumerator(query.collectorNumber);
  if (!numerator) return null;

  const nowIso = new Date(nowMs).toISOString();
  const fetchJson = async (url: string): Promise<Record<string, unknown> | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {Accept: 'application/json'},
      });
      if (!res.ok) return null;
      return (await res.json()) as Record<string, unknown>;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  if (game.includes('pokemon')) {
    const subsetTargets = inferAlphaSubsetTargets(query.collectorNumber, rawSet);
    const tcgdexSet = rawSet ? resolvePokemonTcgdexSetId(rawSet) : null;
    if (!tcgdexSet && subsetTargets.length === 0) return null;
    const setTargets: Array<{tcgdexSetId: string; setCode: string; subsetLabel?: string}> = [
      ...subsetTargets,
      ...(tcgdexSet && !subsetTargets.some((t) => t.tcgdexSetId === tcgdexSet)
        ? [{tcgdexSetId: tcgdexSet, setCode: (rawSet ?? tcgdexSet).toUpperCase()}]
        : []),
    ];
    const ocrVariants = generateNumericOcrVariants(numerator);
    const candidateSet = new Set<string>();
    for (const v of ocrVariants) {
      candidateSet.add(v);
      const unpadded = v.replace(/^0+(?=\d)/, '');
      if (unpadded) candidateSet.add(unpadded);
    }
    const candidates = Array.from(candidateSet);
    const reqLang = normalizeLanguage(query.language);
    // Never fall back to English catalog data for non-English scans.
    const langs =
      reqLang === 'JP'
        ? ['ja']
        : reqLang && reqLang !== 'UNKNOWN' && reqLang !== 'EN'
          ? []
          : ['en'];

    for (const targetSet of setTargets) {
      for (const langSlug of langs) {
        for (const numCandidate of candidates) {
          const data = await fetchJson(
            `https://api.tcgdex.net/v2/${langSlug}/cards/${encodeURIComponent(targetSet.tcgdexSetId)}-${encodeURIComponent(numCandidate)}`,
          );
          if (!data || typeof data.name !== 'string') continue;
          const setObj = (data.set as Record<string, unknown> | undefined) ?? {};
          const cardCountObj = (setObj.cardCount as Record<string, unknown> | undefined) ?? {};
          const officialCount =
            typeof cardCountObj.official === 'number' ? cardCountObj.official : null;
          const localId = typeof data.localId === 'string' ? data.localId : numCandidate;
          const paddedLocal =
            /^\d+$/.test(localId) && officialCount
              ? localId.padStart(Math.max(3, String(officialCount).length), '0')
              : localId;
          const formattedNumber =
            officialCount && !localId.includes('/') && /^\d+$/.test(localId)
              ? `${paddedLocal}/${String(officialCount).padStart(3, '0')}`
              : (query.collectorNumber?.trim() || localId);
          const releaseDate =
            typeof setObj.releaseDate === 'string' ? setObj.releaseDate : null;
          const yearMatch = releaseDate?.match(/^(\d{4})/);
          const rawImage = typeof data.image === 'string' ? data.image : null;
          const imageUrl = rawImage ? `${rawImage}/low.webp` : null;
          const resolvedSetName =
            targetSet.subsetLabel ??
            (typeof setObj.name === 'string' ? setObj.name : targetSet.setCode);
          return {
            catalogId: typeof data.id === 'string' ? data.id : `${targetSet.tcgdexSetId}-${localId}`,
            game: 'Pokémon',
            setCode: targetSet.setCode,
            setName: resolvedSetName,
            collectorNumber: formattedNumber,
            cardName: data.name,
            rarity: typeof data.rarity === 'string' ? data.rarity : 'Unknown',
            year: yearMatch ? Number(yearMatch[1]) : null,
            allowedFinishes: getAllowedFinishes({
              game: 'Pokémon',
              rarity: typeof data.rarity === 'string' ? data.rarity : null,
              cardName: data.name,
            }),
            language: langSlug === 'ja' ? 'JP' : 'EN',
            imageUrl,
            marketPrice: null,
            metadataUpdatedAt: nowIso,
            priceUpdatedAt: nowIso,
          };
        }
      }
    }
    return null;
  }
  if (!rawSet) return null;

  if (game.includes('magic')) {
    const ocrVariants = generateNumericOcrVariants(numerator);
    for (const numCandidate of ocrVariants) {
      const data = await fetchJson(
        `https://api.scryfall.com/cards/${encodeURIComponent(rawSet.toLowerCase())}/${encodeURIComponent(numCandidate)}`,
      );
      if (!data || typeof data.name !== 'string') continue;
      const releasedAt = typeof data.released_at === 'string' ? data.released_at : null;
      const yearMatch = releasedAt?.match(/^(\d{4})/);
      const finishes = Array.isArray(data.finishes)
        ? data.finishes.filter((f): f is string => typeof f === 'string')
        : [];
      const normalizedFinishes = finishes
        .map((f) => (f === 'foil' ? 'holo' : f === 'etched' ? 'etched' : 'normal'))
        .filter((f): f is 'normal' | 'holo' | 'etched' =>
          f === 'normal' || f === 'holo' || f === 'etched',
        );
      const imageUris = (data.image_uris as Record<string, unknown> | undefined) ?? {};
      const imageUrl =
        typeof imageUris.normal === 'string'
          ? imageUris.normal
          : typeof imageUris.small === 'string'
            ? imageUris.small
            : null;
      return {
        catalogId: typeof data.id === 'string' ? data.id : null,
        game: 'Magic: The Gathering',
        setCode: typeof data.set === 'string' ? data.set.toUpperCase() : rawSet.toUpperCase(),
        setName: typeof data.set_name === 'string' ? data.set_name : rawSet.toUpperCase(),
        collectorNumber:
          typeof data.collector_number === 'string' ? data.collector_number : numCandidate,
        cardName: data.name,
        rarity: typeof data.rarity === 'string' ? data.rarity : 'Unknown',
        year: yearMatch ? Number(yearMatch[1]) : null,
        allowedFinishes: normalizedFinishes.length > 0 ? normalizedFinishes : ['normal', 'holo'],
        language: typeof data.lang === 'string' ? normalizeLanguage(data.lang) : 'EN',
        imageUrl,
        marketPrice: null,
        metadataUpdatedAt: nowIso,
        priceUpdatedAt: nowIso,
      };
    }
    return null;
  }

  return null;
}

const CATALOG_VERIFY_LRU_TTL_MS = 1000 * 60 * 10;
const CATALOG_VERIFY_LRU_MAX = 500;
const CATALOG_VERIFY_LRU = new Map<
  string,
  {expiresAt: number; result: CatalogVerificationResult}
>();

function buildCatalogVerifyCacheKey(query: CatalogLookupQuery): string {
  return [
    (query.game ?? '').trim().toLowerCase(),
    (query.setCode ?? '').trim().toUpperCase(),
    (query.collectorNumber ?? '').trim().toUpperCase(),
    (query.cardName ?? '').trim().toLowerCase(),
    (query.rarity ?? '').trim().toLowerCase(),
    (query.language ?? '').trim().toUpperCase(),
  ].join('|');
}

export async function verifyCardAgainstCatalog(
  query: CatalogLookupQuery,
  options?: {
    customLookup?: CatalogLookupFn;
    nowMs?: number;
  },
): Promise<CatalogVerificationResult> {
  const nowMs = options?.nowMs ?? Date.now();

  if (!query.setCode?.trim() || !query.collectorNumber?.trim()) {
    return {
      matched: false,
      source: 'none',
      record: null,
      mismatchReason: 'not_found',
      priceStale: false,
    };
  }

  const cacheKey = !options?.customLookup ? buildCatalogVerifyCacheKey(query) : '';
  if (cacheKey) {
    const lruHit = CATALOG_VERIFY_LRU.get(cacheKey);
    if (lruHit && lruHit.expiresAt > nowMs) {
      // Refresh LRU recency
      CATALOG_VERIFY_LRU.delete(cacheKey);
      CATALOG_VERIFY_LRU.set(cacheKey, lruHit);
      return lruHit.result;
    }
  }

  const cacheAndReturn = (res: CatalogVerificationResult): CatalogVerificationResult => {
    if (cacheKey) {
      if (CATALOG_VERIFY_LRU.size >= CATALOG_VERIFY_LRU_MAX) {
        const oldestKey = CATALOG_VERIFY_LRU.keys().next().value;
        if (oldestKey !== undefined) CATALOG_VERIFY_LRU.delete(oldestKey);
      }
      CATALOG_VERIFY_LRU.set(cacheKey, {
        expiresAt: nowMs + CATALOG_VERIFY_LRU_TTL_MS,
        result: res,
      });
    }
    return res;
  };

  let record: CatalogCardRecord | null = null;
  let source: CatalogVerificationResult['source'] = 'none';
  let priceStale = false;

  if (options?.customLookup) {
    const found = await options.customLookup(query);
    if (found) {
      const metadataFresh = isFresh(found.metadataUpdatedAt, CATALOG_METADATA_TTL_MS, nowMs);
      if (metadataFresh) {
        priceStale = !isFresh(found.priceUpdatedAt, CATALOG_PRICE_TTL_MS, nowMs);
        const queryLang = query.language ? normalizeLanguage(query.language) : null;
        const foundLang = found.language ? normalizeLanguage(found.language) : null;
        const languageMismatched =
          Boolean(queryLang && queryLang !== 'UNKNOWN' && foundLang && foundLang !== queryLang);
        record =
          priceStale || languageMismatched ? {...found, marketPrice: null} : found;
        source = 'custom_lookup';
      }
    }
  } else {
    const cached = await lookupSupabaseCatalogCache(query, nowMs);
    if (cached.record) {
      record = cached.record;
      priceStale = cached.priceStale;
      source = 'supabase_cache';
    } else {
      const local = lookupLocalCatalog(query);
      if (local) {
        record = local;
        source = 'local_catalog';
      } else {
        const live = await lookupLiveFreeCatalog(query, nowMs);
        if (live) {
          record = live;
          source = 'live_catalog';
        }
      }
    }
  }

  if (!record) {
    return cacheAndReturn({
      matched: false,
      source: 'none',
      record: null,
      mismatchReason: 'not_found',
      priceStale,
    });
  }

  if (source !== 'custom_lookup') {
    const queryLang = query.language ? normalizeLanguage(query.language) : null;
    const recordLang = record.language ? normalizeLanguage(record.language) : null;
    if (
      queryLang &&
      queryLang !== 'UNKNOWN' &&
      recordLang &&
      recordLang !== 'UNKNOWN' &&
      recordLang !== queryLang
    ) {
      return cacheAndReturn({
        matched: false,
        source,
        record: null,
        mismatchReason: 'language_mismatch',
        priceStale,
      });
    }
  }

  if (source !== 'live_catalog' && !isSetNameCompatible(query.setName, record.setName)) {
    return cacheAndReturn({
      matched: false,
      source,
      record,
      mismatchReason: 'set_mismatch',
      priceStale,
    });
  }

  if (!cardNamesFuzzyMatch(query.cardName, record.cardName)) {
    return {
      matched: false,
      source,
      record,
      mismatchReason: 'set_number_name_mismatch',
      priceStale,
    };
  }

  if (!isRarityCompatible(query.rarity, record.rarity)) {
    return cacheAndReturn({
      matched: false,
      source,
      record,
      mismatchReason: 'rarity_mismatch',
      priceStale,
    });
  }

  return cacheAndReturn({
    matched: true,
    source,
    record,
    mismatchReason: null,
    priceStale,
  });
}

export function isDigitalPokemonPocketSet(setCode: string | null | undefined): boolean {
  return isDigitalSetForGame('Pokémon', setCode);
}

export function filterAndRankCandidatePrintings(
  candidates: CandidatePrinting[],
  params: {
    game?: string | null;
    collectorNumber?: string | null;
    setCode?: string | null;
    setName?: string | null;
    year?: number | null;
    includeDigitalSets?: boolean;
    limit?: number;
  },
): CandidatePrinting[] {
  return resolvePrintingCandidates({
    game: params.game ?? 'Pokémon',
    candidates,
    collectorNumber: params.collectorNumber,
    setCode: params.setCode,
    setName: params.setName,
    year: params.year,
    includeDigitalSets: params.includeDigitalSets,
    limit: params.limit ?? 6,
  }).candidates;
}

export async function findCandidatePrintingsByName(params: {
  game?: string | null;
  cardName?: string | null;
  collectorNumber?: string | null;
  setCode?: string | null;
  setName?: string | null;
  includeDigitalSets?: boolean;
  supabase?: SupabaseClient | null;
  limit?: number;
}): Promise<CandidatePrinting[]> {
  const limit = params.limit ?? 6;
  const targetName = (params.cardName ?? '').trim();
  if (!targetName) return [];
  const targetGame = normalizeGameToken(params.game);

  const candidates: CandidatePrinting[] = [];
  const seen = new Set<string>();
  const pushUnique = (c: CandidatePrinting) => {
    const key = [
      normalizeCodeToken(c.setCode),
      normalizeCollectorNumber(c.collectorNumber),
      (c.rarity ?? '').trim().toUpperCase(),
      (c.finish ?? '').trim().toLowerCase(),
      (c.setName ?? '').trim().toLowerCase(),
    ].join(':');
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };

  if (params.supabase) {
    try {
      let query = params.supabase
        .from('card_catalog_cache')
        .select('game, set_code, set_name, collector_number, card_name, rarity, release_year, finish, allowed_finishes, valid_finishes, is_sealed, market_price_usd, catalog_image_url, source')
        .eq('is_sealed', false)
        .ilike('card_name', `%${targetName}%`)
        .limit(50);
      if (params.game?.trim()) {
        query = query.eq('game', params.game.trim());
      }
      const {data} = await query;
      if (Array.isArray(data)) {
        for (const row of data as Array<{
          set_code: string | null;
          set_name: string | null;
          collector_number: string | null;
          card_name: string;
          rarity: string | null;
          release_year?: number | null;
          finish: string | null;
          allowed_finishes?: string[] | null;
          valid_finishes?: string[] | null;
          is_sealed?: boolean | null;
          market_price_usd: number | null;
          catalog_image_url?: string | null;
          source: string | null;
        }>) {
          if (row.is_sealed === true) continue;
          if (!cardNamesFuzzyMatch(targetName, row.card_name)) continue;
          const rawValid = Array.isArray(row.valid_finishes)
            ? row.valid_finishes.filter((v) => typeof v === 'string' && v.trim().length > 0)
            : [];
          const normalizedAllowed = Array.from(
            new Set<NormalizedFinish>([
              ...rawValid.map((v) => normalizeFinish(v)),
              ...((row.allowed_finishes ?? []) as NormalizedFinish[]),
            ]),
          ).filter((f) => f !== 'unknown');
          pushUnique({
            cardName: row.card_name,
            setCode: row.set_code ?? '',
            setName: row.set_name ?? '',
            collectorNumber: row.collector_number ?? '',
            rarity: row.rarity ?? null,
            year: typeof row.release_year === 'number' ? row.release_year : null,
            finish: row.finish ?? 'normal',
            imageUrl: row.catalog_image_url ?? null,
            allowedFinishes: normalizedAllowed.length > 0 ? normalizedAllowed : undefined,
            validFinishes: rawValid.length > 0 ? rawValid : undefined,
            marketPrice:
              row.market_price_usd !== null && row.market_price_usd !== undefined
                ? Number(row.market_price_usd)
                : null,
            source: row.source ?? 'card_catalog_cache',
          });
        }
      }
    } catch {
      // Fall through to local catalog
    }
  }

  for (const entry of LOCAL_REFERENCE_CATALOG) {
    if (targetGame && normalizeGameToken(entry.game) !== targetGame) continue;
    if (!cardNamesFuzzyMatch(targetName, entry.cardName)) continue;
    pushUnique({
      catalogId: entry.catalogId ?? `${entry.setCode}-${entry.collectorNumber}`,
      cardName: entry.cardName,
      setCode: entry.setCode,
      setName: entry.setName,
      collectorNumber: entry.collectorNumber,
      rarity: entry.rarity,
      finish: entry.allowedFinishes[0] ?? 'normal',
      allowedFinishes: entry.allowedFinishes,
      language: entry.language ?? 'EN',
      year: entry.year,
      imageUrl: entry.imageUrl ?? null,
      marketPrice: entry.marketPrice,
      source: 'local_catalog',
    });
  }

  // Live free-catalog candidate search (TCGdex / Scryfall) — filter/rank before slicing!
  if (typeof fetch === 'function') {
    try {
      if (targetGame.includes('pokemon')) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        try {
          const res = await fetch(
            `https://api.tcgdex.net/v2/en/cards?name=${encodeURIComponent(targetName)}`,
            {signal: controller.signal, headers: {Accept: 'application/json'}},
          );
          if (res.ok) {
            const list = (await res.json()) as Array<Record<string, unknown>>;
            if (Array.isArray(list)) {
              for (const item of list) {
                const idStr = typeof item.id === 'string' ? item.id : '';
                const nameStr = typeof item.name === 'string' ? item.name : targetName;
                const localId = typeof item.localId === 'string' ? item.localId : '';
                const setPart = idStr.includes('-') ? idStr.split('-')[0].toUpperCase() : '';
                if (!params.includeDigitalSets && isDigitalPokemonPocketSet(setPart)) {
                  continue;
                }
                const imgBase = typeof item.image === 'string' ? item.image : null;
                pushUnique({
                  catalogId: idStr || null,
                  cardName: nameStr,
                  setCode: setPart,
                  setName: setPart,
                  collectorNumber: localId,
                  rarity: null,
                  finish: 'normal',
                  language: 'EN',
                  imageUrl: imgBase ? `${imgBase}/low.webp` : null,
                  marketPrice: null,
                  source: 'tcgdex',
                });
              }
            }
          }
        } finally {
          clearTimeout(timer);
        }
      } else if (targetGame.includes('magic')) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        try {
          const res = await fetch(
            `https://api.scryfall.com/cards/search?q=${encodeURIComponent(`!"${targetName}"`)}&unique=prints`,
            {signal: controller.signal, headers: {Accept: 'application/json'}},
          );
          if (res.ok) {
            const json = (await res.json()) as {data?: Array<Record<string, unknown>>};
            for (const item of json.data ?? []) {
              const setStr = typeof item.set === 'string' ? item.set.toUpperCase() : '';
              if (!params.includeDigitalSets && isDigitalSetForGame('Magic: The Gathering', setStr)) {
                continue;
              }
              const imageUris = (item.image_uris as Record<string, unknown> | undefined) ?? {};
              const prices = (item.prices as Record<string, unknown> | undefined) ?? {};
              const usd = typeof prices.usd === 'string' ? Number(prices.usd) : null;
              const releasedAt =
                typeof item.released_at === 'string' ? item.released_at : null;
              const yearMatch = releasedAt?.match(/^(\d{4})/);
              pushUnique({
                catalogId: typeof item.id === 'string' ? item.id : null,
                cardName: typeof item.name === 'string' ? item.name : targetName,
                setCode: typeof item.set === 'string' ? item.set.toUpperCase() : '',
                setName: typeof item.set_name === 'string' ? item.set_name : '',
                collectorNumber:
                  typeof item.collector_number === 'string' ? item.collector_number : '',
                rarity: typeof item.rarity === 'string' ? item.rarity : null,
                finish: 'normal',
                language: typeof item.lang === 'string' ? normalizeLanguage(item.lang) : 'EN',
                year: yearMatch ? Number(yearMatch[1]) : null,
                imageUrl:
                  typeof imageUris.small === 'string'
                    ? imageUris.small
                    : typeof imageUris.normal === 'string'
                      ? imageUris.normal
                      : null,
                marketPrice: usd && Number.isFinite(usd) ? usd : null,
                source: 'scryfall',
              });
            }
          }
        } finally {
          clearTimeout(timer);
        }
      }
    } catch {
      // Non-fatal: keep already discovered candidates
    }
  }

  return filterAndRankCandidatePrintings(candidates, {
    game: params.game,
    collectorNumber: params.collectorNumber,
    setCode: params.setCode,
    setName: params.setName,
    includeDigitalSets: params.includeDigitalSets,
    limit,
  });
}

export function evaluateCatalogCrossCheck(params: {
  cardName: string;
  setCode: string | null;
  collectorNumber: string | null;
  confidence: number;
  needsFinishReview: boolean;
  hasMarketQuote: boolean;
  catalogVerification: CatalogVerificationResult;
  candidatePrintings: CandidatePrinting[];
  aiDiagnosticReason?: string | null;
}): {
  status: 'matched' | 'needs_review';
  diagnosticReason: string | null;
  candidatePrintings: CandidatePrinting[];
  clearHallucinatedSetNumber?: boolean;
} {
  const {
    cardName,
    setCode,
    confidence,
    needsFinishReview,
    hasMarketQuote,
    catalogVerification,
    candidatePrintings,
    aiDiagnosticReason,
  } = params;

  // 1. Explicit set_code + number mismatch against extracted card name
  if (
    catalogVerification.mismatchReason === 'set_number_name_mismatch' ||
    (catalogVerification.record && !cardNamesFuzzyMatch(cardName, catalogVerification.record.cardName))
  ) {
    const mergedCandidates = [...candidatePrintings];
    if (catalogVerification.record) {
      const rec = catalogVerification.record;
      const exists = mergedCandidates.some(
        (c) =>
          normalizeCodeToken(c.setCode) === normalizeCodeToken(rec.setCode) &&
          normalizeCollectorNumber(c.collectorNumber) === normalizeCollectorNumber(rec.collectorNumber),
      );
      if (!exists) {
        mergedCandidates.unshift({
          cardName: rec.cardName,
          setCode: rec.setCode,
          setName: rec.setName,
          collectorNumber: rec.collectorNumber,
          rarity: rec.rarity,
          finish: rec.allowedFinishes[0] ?? 'normal',
          marketPrice: rec.marketPrice,
          source: catalogVerification.source,
        });
      }
    }
    return {
      status: 'needs_review',
      diagnosticReason: 'set_number_name_mismatch',
      candidatePrintings: mergedCandidates,
      clearHallucinatedSetNumber: true,
    };
  }

  // 2. Missing/unreadable set_code -> check ambiguous reprints vs unreadable_set_code
  if (!setCode || !setCode.trim()) {
    return {
      status: 'needs_review',
      diagnosticReason:
        candidatePrintings.length > 1 ? 'ambiguous_reprint' : 'unreadable_set_code',
      candidatePrintings,
      clearHallucinatedSetNumber: true,
    };
  }

  // 3. Unverified set/number against catalog when pricing also missed and 1-3 real candidate printings exist by title
  if (
    !catalogVerification.matched &&
    !hasMarketQuote &&
    candidatePrintings.length >= 1 &&
    candidatePrintings.length <= 3
  ) {
    return {
      status: 'needs_review',
      diagnosticReason:
        candidatePrintings.length > 1 ? 'ambiguous_reprint' : 'Confirm printing',
      candidatePrintings,
      clearHallucinatedSetNumber: true,
    };
  }

  // 4. Multiple reprints matched when catalog verification & pricing failed
  if (!catalogVerification.matched && !hasMarketQuote && candidatePrintings.length > 1) {
    return {
      status: 'needs_review',
      diagnosticReason: 'ambiguous_reprint',
      candidatePrintings,
      clearHallucinatedSetNumber: true,
    };
  }

  if (catalogVerification.matched) {
    return {
      status: needsFinishReview ? 'needs_review' : 'matched',
      diagnosticReason: needsFinishReview
        ? 'Finish unclear — please verify card finish.'
        : null,
      candidatePrintings: [],
    };
  }

  const confidentRead = confidence >= 0.75 && !needsFinishReview;
  if (hasMarketQuote && confidentRead) {
    return {
      status: 'matched',
      diagnosticReason: null,
      candidatePrintings: [],
    };
  }

  return {
    status: 'needs_review',
    diagnosticReason:
      aiDiagnosticReason?.trim() ||
      (!hasMarketQuote
        ? 'Unmatched in catalog — verify card name, set, and collector number.'
        : 'Low read confidence or finish unclear — please review.'),
    candidatePrintings,
  };
}

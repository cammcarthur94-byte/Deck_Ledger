import {
  CARD_IDENTIFIERS_CHEAT_SHEET,
  resolveCheatSheetGameKey,
} from '@/src/lib/scanning/card-identifiers-cheat-sheet';
import {parseCollectorNumber} from '@/src/lib/scanning/catalogVerifier';
import {
  resolveFinishLock,
  type FinishLockResult,
  type NormalizedFinish,
} from '@/src/lib/scanning/foil-detection';

export interface DecodeCardIdentifiersInput {
  game: string;
  rawRarity?: string | null;
  rarityIndicatorDescription?: string | null;
  rawCollectorNumber?: string | null;
  rawFinish?: string | null;
  imageQuality?: string | null;
  cardName?: string | null;
  catalogFinishes?: string[] | null;
}

export interface DecodedCardIdentifiersResult {
  canonicalRarity: string | null;
  rarityDecodedFromSymbol: boolean;
  collectorNumber: string | null;
  cardNumberNumerator: string | null;
  cardNumberDenominator: string | null;
  isAlwaysFoilRarity: boolean;
  finishResolution: FinishLockResult;
  finish: NormalizedFinish;
  allowedFinishes: NormalizedFinish[];
}

const RAW_SYMBOL_WORDS = new Set([
  'white',
  'black',
  'silver',
  'gold',
  'orange',
  'purple',
  'red',
  'blue',
  'green',
  'yellow',
  'grey',
  'gray',
  'circle',
  'diamond',
  'star',
  'stars',
  'unknown',
  'none',
  'n/a',
]);

const UPPERCASE_RARITY_ACRONYMS = new Set([
  'GX',
  'EX',
  'V',
  'VMAX',
  'VSTAR',
  'LV',
  'SR',
  'SSR',
  'UR',
  'HR',
  'IR',
  'SIR',
  'SAR',
  'AR',
  'CHR',
  'CSR',
  'CUR',
  'CPR',
  'A-CSR',
  'B-CSR',
  'LR',
  'LR+',
  'LR++',
  'C+',
  'U+',
  'R+',
  'C★',
  'U★',
  'R★',
  'R★★',
  'SR★',
  'SR★★',
  'SR★★★',
  'AP',
  'AP★',
  'SEC',
  'SP',
  'L',
  'PR',
  'QCR',
  'SPR',
  'SCR',
  'UC',
  'C',
  'R',
  'M',
  'P',
  'AA',
]);

const EXACT_MIXED_CASE_RARITIES: Record<string, string> = {
  pcc: 'PcC',
  pcr: 'PcR',
  pcsr: 'PcSR',
  'pcsr★★★': 'PcSR★★★',
  'a-csr': 'A-CSR',
  'b-csr': 'B-CSR',
};

const RARITY_ALIAS_MAP: Record<string, string> = {
  c: 'Common',
  common: 'Common',
  u: 'Uncommon',
  uncommon: 'Uncommon',
  r: 'Rare',
  rare: 'Rare',
  'rare holo': 'Rare Holo',
  mythic: 'Mythic',
  'mythic rare': 'Mythic',
  'super rare': 'Super Rare',
  ir: 'Illustration Rare',
  ar: 'Illustration Rare',
  '1 gold star': 'Illustration Rare',
  '1 gold stars': 'Illustration Rare',
  'single gold star': 'Illustration Rare',
  'illustration rare': 'Illustration Rare',
  'art rare': 'Illustration Rare',
  sir: 'Special Illustration Rare',
  sar: 'Special Illustration Rare',
  '2 gold stars': 'Special Illustration Rare',
  '2 gold star': 'Special Illustration Rare',
  'two gold stars': 'Special Illustration Rare',
  'special illustration rare': 'Special Illustration Rare',
  'special art rare': 'Special Illustration Rare',
  hr: 'Hyper Rare',
  '3 gold stars': 'Hyper Rare',
  '3 gold star': 'Hyper Rare',
  'three gold stars': 'Hyper Rare',
  'hyper rare': 'Hyper Rare',
  ur: 'Ultra Rare',
  'ultra rare': 'Ultra Rare',
  rr: 'Double Rare',
  'double rare': 'Double Rare',
  'ace spec rare': 'ACE SPEC Rare',
  'ace spec': 'ACE SPEC Rare',
  acespec: 'ACE SPEC Rare',
  'futuristic rare': 'Futuristic Rare',
  sr: 'Secret Rare',
  'secret rare': 'Secret Rare',
  sec: 'Secret Rare',
  promo: 'Promo',
  'black star promo': 'Promo',
  pr: 'Promo',
  p: 'Promo',
};

function normalizeRarityLookupKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ');
}

/**
 * Formats snake_case, kebab-case, or internal rarity strings (e.g. "rare_holo_gx" -> "Rare Holo GX")
 * into clean human-readable labels.
 */
export function formatRarityDisplayLabel(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'rarity' || lower === 'unknown' || lower === 'n/a' || lower === 'none' || lower === '—') {
    return null;
  }
  const exactMixed = EXACT_MIXED_CASE_RARITIES[lower];
  if (exactMixed) {
    return exactMixed;
  }
  if (trimmed.includes('_') || trimmed.includes('-') || /^[a-z0-9]+(?:[_-][a-z0-9]+)+$/.test(trimmed)) {
    return trimmed
      .split(/[-_\s]+/)
      .filter(Boolean)
      .map((part) => {
        const upper = part.toUpperCase();
        if (UPPERCASE_RARITY_ACRONYMS.has(upper)) return upper;
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      })
      .join(' ');
  }
  if (trimmed === lower) {
    return trimmed
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => {
        const upper = part.toUpperCase();
        if (UPPERCASE_RARITY_ACRONYMS.has(upper)) return upper;
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      })
      .join(' ');
  }
  return trimmed.replace(/\s+/g, ' ');
}

function resolveSingleRarity(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  const normalizedKey = normalizeRarityLookupKey(trimmed);
  const aliased = RARITY_ALIAS_MAP[normalizedKey];
  if (aliased) {
    return aliased;
  }
  if (RAW_SYMBOL_WORDS.has(normalizedKey)) return null;
  if (/^\d*\s*(black|white|silver|gold|orange|purple)\s*(circle|diamond|star|stars|pentagon|gem)s?$/i.test(normalizedKey)) {
    return null;
  }
  const cleaned = formatRarityDisplayLabel(trimmed);
  if (cleaned) {
    console.info('[DeckLedger:RarityReview] Unmapped rarity label:', {
      raw: trimmed,
      cleaned,
    });
  }
  return cleaned;
}

/**
 * Normalizes vision and catalog rarity strings via alias mapping and separator cleanup,
 * falling back to `catalogRarity` when the vision output is blank or a raw symbol color,
 * and preserving unknown non-empty rarity labels instead of coercing them to null.
 */
export function sanitizeRarityValue(
  raw: string | null | undefined,
  catalogRarity?: string | null | undefined,
): string | null {
  return resolveSingleRarity(raw) ?? resolveSingleRarity(catalogRarity);
}

function normalizeDecoderToken(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Deterministic TypeScript decoder that translates Gemini's raw symbol/code transcriptions
 * into canonical rarities, preserves "/" in collector numbers, and enforces `always_foil_rarities`.
 */
export function decodeCardIdentifiers(
  input: DecodeCardIdentifiersInput,
): DecodedCardIdentifiersResult {
  const gameKey = resolveCheatSheetGameKey(input.game);
  const spec = gameKey ? CARD_IDENTIFIERS_CHEAT_SHEET.games[gameKey] : null;

  const parsedNum = parseCollectorNumber(input.rawCollectorNumber);

  // 1. Decode raw symbol description or raw rarity code via game's rarity_decoder
  let canonicalRarity: string | null = sanitizeRarityValue(input.rawRarity);
  let rarityDecodedFromSymbol = false;

  if (spec) {
    const candidates = [
      normalizeDecoderToken(input.rarityIndicatorDescription),
      normalizeDecoderToken(input.rawRarity),
    ].filter(Boolean);

    for (const candidate of candidates) {
      if (spec.rarity_decoder[candidate]) {
        canonicalRarity = spec.rarity_decoder[candidate];
        rarityDecodedFromSymbol = true;
        break;
      }
      // Substring match against longer symbol descriptions (e.g. "bottom-left 2 gold stars")
      const matchedEntry = Object.entries(spec.rarity_decoder)
        .sort((a, b) => b[0].length - a[0].length)
        .find(([pattern]) => candidate.includes(pattern));
      if (matchedEntry) {
        canonicalRarity = matchedEntry[1];
        rarityDecodedFromSymbol = true;
        break;
      }
    }
  }

  // 2. Check always_foil_rarities from cheat sheet
  const isAlwaysFoilRarity = Boolean(
    spec &&
      canonicalRarity &&
      spec.always_foil_rarities.some(
        (r) => r.toLowerCase() === canonicalRarity!.toLowerCase(),
      ),
  );

  // 3. Enforce rarity-to-finish rules via unified foil-detection normalizer
  const finishResolution = resolveFinishLock({
    game: input.game,
    rarity: canonicalRarity,
    cardName: input.cardName,
    rawFinish: input.rawFinish,
    imageQuality: input.imageQuality,
    catalogFinishes: input.catalogFinishes,
  });

  // Extra safeguard if cheat sheet marks rarity as always-foil
  let safeFinish = finishResolution.finish;
  let safeAllowed = finishResolution.allowedFinishes;
  if (isAlwaysFoilRarity) {
    safeAllowed = safeAllowed.filter((f) => f !== 'normal');
    if (safeAllowed.length === 0) {
      safeAllowed = ['holo'];
    }
    if (safeFinish === 'normal') {
      safeFinish = safeAllowed.includes('holo') ? 'holo' : safeAllowed[0];
    }
  }

  return {
    canonicalRarity,
    rarityDecodedFromSymbol,
    collectorNumber: parsedNum.collector_number,
    cardNumberNumerator: parsedNum.card_number_numerator,
    cardNumberDenominator: parsedNum.card_number_denominator,
    isAlwaysFoilRarity,
    finishResolution: {
      ...finishResolution,
      finish: safeFinish,
      allowedFinishes: safeAllowed,
    },
    finish: safeFinish,
    allowedFinishes: safeAllowed,
  };
}

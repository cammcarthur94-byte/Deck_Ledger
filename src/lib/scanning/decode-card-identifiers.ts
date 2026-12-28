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
  let canonicalRarity: string | null = input.rawRarity?.trim() || null;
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

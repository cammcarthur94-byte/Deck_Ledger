import type {CropMode, CropRegionKey} from '@/src/lib/scanning/cropRegions';
import type {NormalizedFinish} from '@/src/lib/scanning/foil-detection';
import {DEFAULT_CARD_CATEGORIES} from '@/src/types/domain';

export interface ScanIdentifiersRead {
  setSymbolDescription: string | null;
  setCodeLocation: string | null;
  rarityIndicatorDescription: string | null;
  copyrightLine: string | null;
  foilCueDescription: string | null;
}

export type ScanEscalationReason =
  | 'low_confidence'
  | 'poor_image_quality'
  | 'crossover_or_unknown_game'
  | 'catalog_mismatch'
  | 'set_number_name_mismatch'
  | 'ambiguous_reprint'
  | 'missing_set_or_number'
  | 'finish_ambiguous'
  | 'language_uncertain';

export interface ScanMeta {
  modelUsed: 'pass1' | 'pass1+pass2';
  pass1Model: string;
  pass2Model: string | null;
  escalationReason: ScanEscalationReason | null;
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  mediaResolution?: string;
  latencyMs: number;
  catalogMatched: boolean;
  priceSource?: string;
  isEnRefPrice?: boolean;
}

export interface CandidatePrinting {
  catalogId?: string | null;
  cardName: string;
  setCode: string;
  setName: string;
  collectorNumber: string;
  rarity: string | null;
  finish: string;
  language?: string | null;
  year?: number | null;
  imageUrl?: string | null;
  allowedFinishes?: NormalizedFinish[];
  validFinishes?: string[];
  marketPrice: number | null;
  source: string;
}

export interface SportsCardDetails {
  player: string | null;
  team: string | null;
  sport: string | null;
  brand: string | null;
  rookie: boolean | null;
  autograph: boolean | null;
  serialNumber: string | null;
}

export interface GeminiCardScanResult {
  game: string;
  cardName: string;
  setName: string | null;
  setCode: string | null;
  collectorNumber: string | null;
  cardNumberNumerator?: string | null;
  cardNumberDenominator?: string | null;
  printedSetCode?: string | null;
  printedCardNumber?: string | null;
  printedCopyrightYear?: string | null;
  rarity: string | null;
  finish: NormalizedFinish;
  allowedFinishes: NormalizedFinish[];
  validFinishes?: string[];
  autoLocked: boolean;
  needsFinishReview: boolean;
  language: string;
  languageConfidence?: number;
  year: number | null;
  conditionEstimate: string;
  imageQuality: string;
  confidence: number;
  marketPrice?: number | null;
  isEnRefPrice?: boolean;
  marketQuote?: {is_en_ref?: boolean} | null;
  catalogVerified?: boolean;
  verificationMethod?: 'exact_match' | 'visual_choice' | 'needs_review';
  officialImageUrl?: string | null;
  suggestedMatches?: CandidatePrinting[];
  candidatePrintings?: CandidatePrinting[];
  visualTieBreakerUsed?: boolean;
  visualTieBreakerReason?: string | null;
  identifiersRead: ScanIdentifiersRead;
  diagnosticReason: string;
  sportsDetails?: SportsCardDetails;
  scanMeta?: ScanMeta;
}

export interface ScanApiResponse {
  mode: CropMode;
  cropsSent: CropRegionKey[];
  result: GeminiCardScanResult;
  scanMeta?: ScanMeta;
}

export const MTG_CROSSOVER_HINTS = [
  'universes beyond',
  'lord of the rings',
  'tales of middle-earth',
  'warhammer 40,000',
  'warhammer 40k',
  'doctor who',
  'fallout',
  'assassin\'s creed',
  'jurassic world',
  'transformers',
  'final fantasy',
  'wizards of the coast',
  'wotc',
  'magic: the gathering',
  'deckmaster',
];

const CROSSOVER_IP_MARKERS = [
  'universes beyond',
  'lord of the rings',
  'tales of middle-earth',
  'warhammer',
  'doctor who',
  'fallout',
  'assassin\'s creed',
  'jurassic world',
  'transformers',
  'final fantasy',
  'marvel',
];

export function isPossibleCrossoverCard(params: {
  rawGame?: string | null;
  cardName?: string | null;
  setName?: string | null;
  copyrightLine?: string | null;
}): boolean {
  const combined = [params.rawGame, params.cardName, params.setName, params.copyrightLine]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return CROSSOVER_IP_MARKERS.some((marker) => combined.includes(marker));
}

export function normalizeGameClassification(params: {
  rawGame: string | null | undefined;
  cardName?: string | null;
  setName?: string | null;
  copyrightLine?: string | null;
  setSymbolDescription?: string | null;
}): string {
  const combined = [
    params.rawGame,
    params.setName,
    params.copyrightLine,
    params.setSymbolDescription,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const raw = (params.rawGame ?? '').trim().toLowerCase();
  const isExplicitMtg =
    raw.includes('magic') ||
    raw === 'mtg' ||
    combined.includes('wizards of the coast') ||
    combined.includes('wotc') ||
    combined.includes('universes beyond') ||
    combined.includes('deckmaster');
  const isFinalFantasyTcg =
    !isExplicitMtg &&
    (raw === 'fftcg' ||
      raw.includes('final fantasy tcg') ||
      combined.includes('square enix') ||
      (raw.includes('final fantasy') && !combined.includes('magic')));

  if (isFinalFantasyTcg) {
    return 'Final Fantasy TCG';
  }

  // Crossover routing: MTG Universes Beyond stays Magic: The Gathering
  if (MTG_CROSSOVER_HINTS.some((hint) => combined.includes(hint))) {
    return 'Magic: The Gathering';
  }
  if (
    raw.includes('pokemon') ||
    raw.includes('pokémon') ||
    combined.includes('creatures/game freak')
  ) {
    return 'Pokémon';
  }
  if (raw.includes('magic') || raw === 'mtg') {
    return 'Magic: The Gathering';
  }
  if (
    raw.includes('yu-gi-oh') ||
    raw.includes('yugioh') ||
    combined.includes('kazuki takahashi') ||
    combined.includes('studio dice')
  ) {
    return 'Yu-Gi-Oh!';
  }
  if (raw.includes('lorcana') || combined.includes('ravensburger')) {
    return 'Disney Lorcana';
  }
  if (raw.includes('one piece') || combined.includes('eiichiro oda')) {
    return 'One Piece';
  }
  if (raw.includes('riftbound')) {
    return 'Riftbound';
  }
  if (raw.includes('dragon ball')) {
    return 'Dragon Ball Super';
  }
  if (raw.includes('star wars')) {
    return 'Star Wars: Unlimited';
  }
  if (raw.includes('union arena')) {
    return 'Union Arena';
  }
  if (raw.includes('gundam')) {
    return 'Gundam Card Game';
  }
  if (raw.includes('grand archive') || combined.includes('weebs of the shore')) {
    return 'Grand Archive';
  }
  if (raw.includes('naruto')) {
    return 'Naruto';
  }
  if (
    raw.includes('flesh and blood') ||
    raw === 'fab' ||
    combined.includes('legend story studios')
  ) {
    return 'Flesh and Blood';
  }
  if (raw.includes('digimon') || combined.includes('akiyoshi hongo')) {
    return 'Digimon';
  }
  if (
    raw.includes('sport') ||
    raw.includes('panini') ||
    raw.includes('topps') ||
    raw.includes('upper deck') ||
    raw.includes('bowman')
  ) {
    return 'Sports Cards';
  }

  const exact = DEFAULT_CARD_CATEGORIES.find((c) => c.toLowerCase() === raw);
  return exact ?? (params.rawGame?.trim() || 'Sports Cards');
}

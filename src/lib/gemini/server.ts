import {GoogleGenAI} from '@google/genai';
import {
  cleanCollectorNumber,
  stripTrailingCollectorNumber,
  stripTrailingSetCode,
} from '@/src/lib/inventory/normalize';
import {
  estimateGeminiCostUsd,
  logScanTelemetry,
} from '@/src/lib/gemini/telemetry';
import {
  acquireGeminiConcurrencySlot,
  MAX_CONCURRENT_GEMINI_SCANS,
} from '@/src/lib/gemini/concurrency';
import {
  getCandidateReferenceId,
  runVisualTieBreaker,
  shouldRunVisualTieBreaker,
  type VisualTieBreakerInvoker,
  type VisualTieBreakerOutcome,
} from '../../../server-api/scans/visualTieBreaker';
import {
  classifyScanDiagnosticCategory,
  findCandidatePrintingsByName,
  findUniqueCatalogMatchByNameAndNumber,
  normalizeGameCodeOcrLookalikes,
  parseCollectorNumber,
  resolvePokemonSetDisplayName,
  validateCatalogSanityCheck,
  validateEraAndReprintCrossCheck,
  validateMtgSymbolColorRarity,
  verifyCardAgainstCatalog,
  type CatalogLookupFn,
  type CatalogVerificationResult,
} from '@/src/lib/scanning/catalogVerifier';
import {
  isPossibleCrossoverCard,
  normalizeGameClassification,
  type CandidatePrinting,
  type GeminiCardScanResult,
  type ScanEscalationReason,
  type ScanIdentifiersRead,
  type ScanMeta,
} from '@/src/lib/scanning/classification';
import type {SourceCropRegionKey} from '@/src/lib/scanning/cropRegions';
import {resolveFinishLock} from '@/src/lib/scanning/foil-detection';
import {isLanguageUncertain, normalizeLanguage} from '@/src/lib/scanning/language';
import type {
  ScanBatchHints,
  ValidatedCropInput,
} from '@/src/lib/scanning/requestValidation';
import {
  getDbsReferenceCandidates,
  isDbsGame,
  loadDbsReferenceBase64,
  shouldAttachDbsReferencesInPass2,
} from '@/src/lib/scanning/dbsReferences';
import {
  buildGameCheatSheetPromptSection,
} from '@/src/lib/scanning/card-identifiers-cheat-sheet';
import {
  decodeCardIdentifiers,
  sanitizeRarityValue,
} from '@/src/lib/scanning/decode-card-identifiers';
import {
  fetchRecentCorrectionHints,
} from '@/src/lib/scanning/scanCorrections';
import {
  findPokemonSetSymbol,
  loadPokemonSymbolBase64,
} from '@/src/lib/scanning/pokemonSetSymbols';
import {
  findMtgSetSymbol,
  loadMtgSymbolData,
  shouldAttachMtgSymbolInPass2,
} from '@/src/lib/scanning/mtgSetSymbols';
import {
  fetchYgoprodeckSetCardInfo,
  findYugiohSetByCode,
  getYugiohRarityReferenceCandidates,
  isYugiohGame,
  loadYugiohReferenceBase64,
  shouldAttachYugiohReferencesInPass2,
} from '@/src/lib/scanning/yugiohReferences';
import {
  findLorcanaSet,
  getLorcanaReferenceCandidates,
  loadLorcanaReferenceBase64,
  shouldAttachLorcanaPass2References,
} from '@/src/lib/scanning/lorcanaReferences';
import {
  autoResolveUniqueCandidateByCollectorNumber,
  buildConfirmPrintingDiagnostic,
  loadPass2LocalSymbolCandidates,
  resolveReadableSetInfo,
  resolveSetFromRawExtraction,
} from '@/src/lib/scanning/printingDisplay';
import {selectCropsForSetIdentifierZone} from '@/src/lib/scanning/cropRegions';
import {
  getDigimonReferenceCandidates,
  isDigimonGame,
  loadDigimonReferenceBase64,
  shouldAttachDigimonReferencesInPass2,
  shouldShortCircuitDigimonPass2,
} from '@/src/lib/scanning/digimonReferences';
import {
  findFabSetByCode,
  getFabReferenceCandidates,
  loadFabReferenceBase64,
  shouldAttachFabReferencesInPass2,
  shouldBypassFabPass2,
} from '@/src/lib/scanning/fabReferences';
import {
  findOnePieceSetByCode,
  getOnePieceReferenceCandidates,
  isOnePieceGame,
  loadOnePieceReferenceBase64,
  shouldAttachOnePieceReferencesInPass2,
  shouldShortCircuitOnePiecePass2,
} from '@/src/lib/scanning/onepieceReferences';
import {
  getNarutoReferenceCandidates,
  isNarutoGame,
  loadNarutoReferenceBase64,
  shouldAttachNarutoPass2References,
} from '@/src/lib/scanning/narutoReferences';
import {
  getRoiCropRegions,
  isSportsFrontOnlyGame,
  type RoiRegionSpec,
} from '@/src/lib/scanning/roiProfiles';

export const DEFAULT_GEMINI_MODEL_PASS1 = 'gemini-3.1-flash-lite';
export const DEFAULT_GEMINI_MODEL_PASS2 = 'gemini-3-flash-preview';

export const PASS1_TIMEOUT_MS = 25_000;
export const EXTERNAL_FETCH_TIMEOUT_MS = 4_000;
export const PASS2_TIMEOUT_MS = 10_000;
export const PASS2_IMAGE_DOWNLOAD_TIMEOUT_MS = 4_000;

export function getGeminiPass1Model(): string {
  return process.env.GEMINI_MODEL_PASS1?.trim() || DEFAULT_GEMINI_MODEL_PASS1;
}

export function getGeminiPass2Model(): string {
  return process.env.GEMINI_MODEL_PASS2?.trim() || DEFAULT_GEMINI_MODEL_PASS2;
}

export class GeminiScannerError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = 'GeminiScannerError';
    this.status = status;
  }
}

export interface RawGeminiCardJson {
  game: string | null;
  cardName: string;
  setName?: string | null;
  printed_set_code?: string | null;
  printed_card_number?: string | null;
  printed_copyright_year?: string | null;
  raw_set_code?: string | null;
  raw_collector_number?: string | null;
  raw_set_total?: string | null;
  raw_copyright_year?: string | null;
  raw_set_symbol_description?: string | null;
  set_identifier_zone?: string | null;
  setCode: string | null;
  collectorNumber: string | null;
  rarity: string | null;
  year: number | null;
  finish: string;
  language: string | null;
  languageConfidence?: number | null;
  conditionEstimate: string | null;
  imageQuality: string;
  confidence: number;
  diagnosticReason?: string | null;
  identifiersRead?: Partial<ScanIdentifiersRead> | null;
  player?: string | null;
  team?: string | null;
  sport?: string | null;
  brand?: string | null;
  rookie?: boolean | null;
  autograph?: boolean | null;
  serial_number?: string | null;
}

export interface GeminiPassTokenUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
}

export interface GeminiPassCallRequest {
  pass: 'pass1' | 'pass2';
  model: string;
  systemInstruction: string;
  userPrompt: string;
  crops: ValidatedCropInput[];
  temperature: number;
  responseMimeType: 'application/json';
  schema: Record<string, unknown>;
  thinkingBudget: number | null;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface GeminiPassCallResponse {
  rawJson: RawGeminiCardJson;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
    input_tokens?: number;
    output_tokens?: number;
    total_input_tokens?: number;
    total_output_tokens?: number;
  };
}

export type GeminiPassInvoker = (
  req: GeminiPassCallRequest,
) => Promise<GeminiPassCallResponse>;

/**
 * Compact Pass 1 instruction — intentionally lean to minimize input/output token cost.
 */
export const CARD_SCAN_PASS1_INSTRUCTION = [
  'You are a fast, exact trading card & sports card identifier reader.',
  'Read the single stitched contact sheet (badges: FULL, TL, TR, BL, BR, MID-R, BOTTOM) or labeled crops.',
  'When a zoomed bottomStrip / BOTTOM ROI image is attached, use that zoomed bottom strip strictly to read the exact set symbol/code, collector number (XXX/YYY), regulation mark, and copyright/language text.',
  'Anchor strictly on the printed metadata block (bottom-left/bottom-right collector number XXX/YYY, set code/symbol, regulation mark, copyright line) rather than guessing from artwork alone.',
  'FULL-ZONE SET-IDENTIFIER SCAN (DO NOT STOP AT THE FIRST CORNER): Methodically inspect ALL 6 candidate zones before outputting null or "Unknown Set":',
  '  1) bottom_left: modern Pokémon 3-letter code + regulation mark, MTG 3-letter code + collector #, Lorcana number/total • lang • set, vintage WOTC cues.',
  '  2) bottom_right: One Piece card code (OP05-042), modern/mid-era Pokémon set symbol & collector #, Digimon/DBS/SWU IDs.',
  '  3) top_left_top_right: early/edge-case set stamps, promo numbers, sports card brand/year/card #.',
  '  4) under_artwork: Yu-Gi-Oh! right-side set code (LOB-EN005), left-side edition text, promo stamps.',
  '  5) beside_artwork_edges: MTG middle-right expansion symbol, vintage Pokémon right-edge set symbol, vertical card codes.',
  '  6) bottom_center: Flesh and Blood set+collector code, Lorcana rarity ink icon, copyright year & trademark line.',
  'If the primary zone for the detected game is blurry, glared, or blank, explicitly inspect the remaining zones before returning null.',
  'Classify game from frame layout & copyright before title (MTG Universes Beyond = "Magic: The Gathering"; Square Enix Opus cards = "Final Fantasy TCG").',
  'STEP 0 GAME ROUTING & CROSS-GAME DISAMBIGUATION:',
  '  - Gundam Card Game: Bandai mecha/sci-fi layout (UNIT, PILOT, COMMAND, BASE, RESOURCE), card code & rarity in TOP-RIGHT corner (GD##-###, ST##-###, EB##-###, EXBP-###, EXB-###, EXR-###). Never confuse with One Piece (OP##-### bottom-right) or Digimon (BT##-### bottom-right).',
  '  - Union Arena: Bandai anime layout with Required Energy top-left, BP bottom-right, Trigger strip on right edge (or ACTION POINT card), and code in BOTTOM-LEFT (UE##BT/XXX-#-###, UE##ST/..., UP##BT/...). Never confuse with Weiß Schwarz (XXX/W##-E### with Level/Cost/Soul icons) or Naruto (###/140 + 1st Edition bottom-right).',
  '  - Grand Archive: Element icon upper-right, yellow Reserve Cost or blue Memory Cost upper-left, bottom-left strip with 3-letter set code + edition (1st/Alter) + card number + colored rarity badge (C/U/R/SR/UR/CSR/CUR/CPR).',
  '  - Final Fantasy TCG: Elemental CP crystal upper-left, card type (Forward, Backup, Summon, Monster), Power bottom-right on Forwards, and fused Opus-number-rarity code at BOTTOM-CENTER (1-001H, 22-045L, PR-001).',
  'Supported games: Pokémon, Magic: The Gathering, Yu-Gi-Oh!, Disney Lorcana, One Piece, Riftbound, Dragon Ball Super, Star Wars: Unlimited, Union Arena, Gundam Card Game, Grand Archive, Final Fantasy TCG, Naruto, Flesh and Blood, Digimon, Sports Cards.',
  'Extract: game (or null if uncertain), cardName, printed_set_code, printed_card_number (preserve exact slash e.g. "232/091"), printed_copyright_year, raw_set_code, raw_collector_number, raw_set_total, raw_copyright_year, raw_set_symbol_description, set_identifier_zone, setCode, collectorNumber, rarity, year, finish (normal|holo|reverse_holo|etched|unknown), language (EN|JP|KR|ZH-CN|ZH-TW|FR|DE|ES|IT|PT|OTHER|UNKNOWN), languageConfidence (0-100), conditionEstimate, imageQuality (good|glare|blur|tilt), confidence (0-100 or 0-1).',
  'For language: default to "EN" unless non-Latin script (Japanese kanji/hiragana/katakana, Korean hangul, Chinese hanzi) or explicit non-English rules/title text is clearly printed on the card. Never infer "JP" just because a set name or art style is recognized. Return "UNKNOWN" only if text is unreadable.',
  'Return raw_set_symbol_description: null whenever raw_set_code is clearly read (saves output tokens). Return raw visual facts for symbols only when raw_set_code is blank or illegible. Ignore copyright years (save as printed_copyright_year) and gameplay stats (HP, ATK, DEF, Power, Cost, Mana, CP, DP, Level, jersey numbers).',
  'Transcribe only characters you can clearly read. If any character in the set code or collector number is obscured by blur or glare, return null rather than guessing.',
  'Keep JSON lean: omit verbose diagnosticReason (use "") whenever confidence >= 85 and imageQuality is "good".',
].join('\n');

/**
 * Sports Front + Back paired extraction instruction (temperature: 0, literal-first JSON).
 */
export const SPORTS_FRONT_BACK_INSTRUCTION = [
  'You are a precision Sports Card identification engine for DeckLedger.',
  'You receive the FRONT image and BACK image (plus an optional enhanced BACK ROI strip) of a SINGLE sports card.',
  'FROM THE FRONT: extract player, team, sport, brand (e.g. Panini Prizm, Topps Chrome, Upper Deck), rookie (true if RC badge/Rookie Card indicator is visible, else false), parallel/refractor finish (normal|holo|etched|unknown), and autograph (true if signed/autographed, else false).',
  'FROM THE BACK: transcribe literal printed_card_number, printed_copyright_year, exact setName/subset, and serial_number (e.g. "12/99", or null if not numbered/obscured).',
  'STRICT HONESTY: Return null for any back field (printed_card_number, printed_copyright_year, serial_number, setCode) that is obscured by glare, blur, or missing—NEVER guess or fabricate.',
  'Set game to "Sports Cards" and cardName to the player name.',
].join('\n');

export const SPORTS_FRONT_BACK_JSON_SCHEMA = {
  type: 'object',
  properties: {
    game: {type: ['string', 'null']},
    cardName: {type: 'string'},
    player: {type: ['string', 'null']},
    team: {type: ['string', 'null']},
    sport: {type: ['string', 'null']},
    brand: {type: ['string', 'null']},
    rookie: {type: ['boolean', 'null']},
    autograph: {type: ['boolean', 'null']},
    serial_number: {type: ['string', 'null']},
    setName: {type: ['string', 'null']},
    printed_set_code: {type: ['string', 'null']},
    printed_card_number: {type: ['string', 'null']},
    printed_copyright_year: {type: ['string', 'null']},
    raw_set_code: {type: ['string', 'null']},
    raw_collector_number: {type: ['string', 'null']},
    raw_set_total: {type: ['string', 'null']},
    raw_copyright_year: {type: ['string', 'null']},
    raw_set_symbol_description: {type: ['string', 'null']},
    set_identifier_zone: {type: ['string', 'null']},
    setCode: {type: ['string', 'null']},
    collectorNumber: {type: ['string', 'null']},
    rarity: {type: ['string', 'null']},
    year: {type: ['integer', 'null']},
    finish: {
      type: 'string',
      enum: ['normal', 'holo', 'reverse_holo', 'etched', 'unknown'],
    },
    language: {type: 'string'},
    languageConfidence: {type: 'number'},
    conditionEstimate: {type: 'string'},
    imageQuality: {
      type: 'string',
      enum: ['good', 'glare', 'blur', 'tilt'],
    },
    confidence: {type: 'number'},
    diagnosticReason: {type: ['string', 'null']},
  },
  required: [
    'game',
    'cardName',
    'player',
    'team',
    'sport',
    'brand',
    'rookie',
    'autograph',
    'serial_number',
    'setName',
    'printed_set_code',
    'printed_card_number',
    'printed_copyright_year',
    'setCode',
    'collectorNumber',
    'rarity',
    'year',
    'finish',
    'language',
    'languageConfidence',
    'conditionEstimate',
    'imageQuality',
    'confidence',
  ],
} as const;

/**
 * Full Pass 2 multimodal instruction with complete per-game visual indicator rules.
 */
export const CARD_SCAN_SYSTEM_INSTRUCTION = [
  'You are a precision trading card and sports card identification engine for DeckLedger.',
  'You receive a labeled contact sheet (FULL, TL, TR, BL, BR, MID-R, BOTTOM) or multiple labeled close-up crops from a SINGLE card photo.',
  '',
  'STEP 1 — GAME-FIRST CLASSIFICATION & CROSSOVER RULE:',
  '- Classify game strictly from the card frame layout, mana/energy icons, card back/template style, and publisher copyright line BEFORE reading the card title.',
  '- Crossover rule: Magic: The Gathering *Universes Beyond* cards (Lord of the Rings, Warhammer 40,000, Doctor Who, Fallout, Assassin\'s Creed, Marvel, Final Fantasy, Jurassic World, Transformers) MUST be classified as "Magic: The Gathering" based on MTG mana symbols, frame, P/T box, and Wizards of the Coast copyright.',
  '- Supported canonical game categories: Pokémon, Magic: The Gathering, Yu-Gi-Oh!, Disney Lorcana, One Piece, Riftbound, Dragon Ball Super, Star Wars: Unlimited, Union Arena, Gundam Card Game, Grand Archive, Final Fantasy TCG, Naruto, Flesh and Blood, Digimon, Sports Cards.',
  '',
  'STEP 2 — PER-GAME VISUAL INDICATOR RULES (READ THE LABELED REGIONS EXPLICITLY):',
  '- When a zoomed bottomStrip / BOTTOM ROI image is attached, use that zoomed bottom strip strictly to read the exact set symbol/code, collector number (XXX/YYY), regulation mark, and copyright/language text.',
  '- Pokémon: Inspect BL / BR / BOTTOM for set code (e.g. SVI, MEW), set symbol, collector number (e.g. 199/165), rarity symbol (circle/diamond/star/double-star/gold star), and copyright year (e.g. ©2023 Pokémon). Distinguish holo (art box foil), reverse_holo (border/text-box foil or Poké Ball/Master Ball pattern), etched, and normal.',
  '- Magic: The Gathering: Inspect MID-R type line for expansion symbol & rarity color (black=Common, silver=Uncommon, gold=Rare, orange-red=Mythic). Inspect BL for 3-letter set code + collector number + foil star vs. non-foil dot, and BR for year/copyright. Never output reverse_holo for MTG.',
  '- Yu-Gi-Oh!: Inspect MID-R below artwork for set code (e.g. LOB-EN001), title lettering & artwork foil for rarity (Common, Rare, Super Rare, Ultra Rare, Secret Rare, Quarter Century Secret Rare), and BR for copyright year.',
  '- Disney Lorcana: Inspect BL for collector number + set number icon (e.g. 207/204 · EN · 1), BOTTOM center for rarity shape/hexagon, and BR for copyright year.',
  '- One Piece: Inspect BR for card code (e.g. OP05-119), block icon, rarity code (C/UC/R/SR/SEC/L/SP), and copyright year.',
  '- Gundam Card Game: ROI focus on TOP-RIGHT corner (card code, rarity, +/++, and β Edition Beta symbol) + card title bar (UNIT, PILOT, COMMAND, BASE, RESOURCE). Keep full code (GD01-001, ST02-001, EB01-001, EXBP-001). Inspect closely for + or ++ next to rarity (C+, U+, R+, LR+, LR++) and report the β symbol as "Edition Beta" in identifiersRead.setSymbolDescription/diagnosticReason. Never confuse with One Piece (OP##-### bottom-right) or Digimon (BT##-### bottom-right).',
  '- Union Arena: ROI focus on BOTTOM-LEFT corner (full set/IP code e.g. UE01BT/BLC-1-085, UE##ST/..., UP##BT/..., rarity letter, and exact star count) + art/signature area. Explicitly count stars next to rarity (0, 1=★, 2=★★, 3=★★★, e.g., SR, SR★, SR★★, SR★★★, PcSR★★★, AP★). Flag foil signatures and serial numbers (e.g. 01/50) as variant cues. Never misclassify as Weiß Schwarz or Naruto.',
  '- Grand Archive: ROI focus on BOTTOM-LEFT metadata strip (3-letter set code, 1st vs Alter edition mark, card number, colored rarity badge C/U/R/SR/UR/CSR/CUR/CPR) + full art frame. Detect over-frame art + gold artist signature (CSR, CPR) or engraved serial number (CUR e.g. 1/70). Extract 1st Edition vs Alter Edition whenever visible, and detect Foil vs Normal finish independently of rarity.',
  '- Final Fantasy TCG: ROI focus on BOTTOM-CENTER code strip + top card name bar + border area. Read exact fused code (22-045L, 1-001H, PR-001) as collectorNumber and map trailing letter (C=Common, R=Rare, H=Hero, L=Legend, S=Starter, B=Boss, PR=Promo). Explicitly check whether artwork is borderless behind floating text (Full Art) and whether surface is Foil vs Normal. Distinguish from MTG Universes Beyond (MTG mana symbols, P/T box, WOTC copyright).',
  '- Other TCGs (Riftbound, Dragon Ball Super, Star Wars: Unlimited, Naruto, Flesh and Blood, Digimon): Scan BL, BR, MID-R, and BOTTOM for alphanumeric set codes, rarity codes, language tags, and copyright years.',
  '- Sports Cards: Read player name, brand/set, year, card number, parallel/refractor/serial numbering cues (e.g. /99), and finish (normal, holo, etched).',
  '',
  'STEP 3 — STRICT LANGUAGE & SCRIPT DETECTION:',
  '- Default to "EN" unless non-Latin script or explicit non-English text is clearly printed in the card title, rules text, or attack/ability descriptions (ignore the English game logo). Never infer "JP" from artwork style or set name alone.',
  '- Non-Latin script cues: Japanese kanji/hiragana/katakana → "JP"; Korean hangul → "KR"; Simplified Chinese hanzi → "ZH-CN"; Traditional Chinese hanzi → "ZH-TW".',
  '- European accented keyword cues: French (é/è/ê/à, "Évolution", "Faiblesse") → "FR"; German (ä/ö/ü/ß, "Entwicklung", "Schwäche") → "DE"; Spanish (á/é/í/ó/ú/ñ, "Evolución", "Debilidad") → "ES"; Italian ("Evoluzione", "Debolezza") → "IT"; Portuguese (ã/õ/ç, "Evolução", "Fraqueza") → "PT".',
  '- Output canonical code (EN, JP, KR, ZH-CN, ZH-TW, FR, DE, ES, IT, PT, OTHER, UNKNOWN) and languageConfidence (0-100). If text is too blurry/glared to read, return "UNKNOWN".',
  '',
  'STEP 4 — LITERAL-FIRST TRANSCRIPTION, STRICT HONESTY & FINISH SAFETY:',
  '- Transcribe printed_set_code, printed_card_number (preserve exact XXX/YYY format, e.g. "232/091", never strip the slash), and printed_copyright_year as literal strings BEFORE normalized setCode and collectorNumber.',
  '- Transcribe only characters you can clearly read. If any character in the set code or collector number is obscured by blur or glare, return null rather than guessing.',
  '- Record exact observations in identifiersRead: setSymbolDescription, setCodeLocation, rarityIndicatorDescription, copyrightLine, foilCueDescription.',
  '- If ANY indicator (year, rarity, setCode, collectorNumber, or foil cue) is obscured by glare, sleeve reflection, or blur in the close-up regions, return null for that field (and "unknown" for finish) and explain briefly in diagnosticReason. Never fabricate a year, rarity, or finish.',
  '- Output finish strictly as one of: normal, holo, reverse_holo, etched, unknown.',
].join('\n');

export const CARD_SCAN_PASS1_JSON_SCHEMA = {
  type: 'object',
  properties: {
    game: {type: ['string', 'null']},
    cardName: {type: 'string'},
    setName: {type: ['string', 'null']},
    printed_set_code: {type: ['string', 'null']},
    printed_card_number: {type: ['string', 'null']},
    printed_copyright_year: {type: ['string', 'null']},
    raw_set_code: {type: ['string', 'null']},
    raw_collector_number: {type: ['string', 'null']},
    raw_set_total: {type: ['string', 'null']},
    raw_copyright_year: {type: ['string', 'null']},
    raw_set_symbol_description: {type: ['string', 'null']},
    set_identifier_zone: {type: ['string', 'null']},
    setCode: {type: ['string', 'null']},
    collectorNumber: {type: ['string', 'null']},
    rarity: {type: ['string', 'null']},
    year: {type: ['integer', 'null']},
    finish: {
      type: 'string',
      enum: ['normal', 'holo', 'reverse_holo', 'etched', 'unknown'],
    },
    language: {type: 'string'},
    languageConfidence: {type: 'number'},
    conditionEstimate: {type: 'string'},
    imageQuality: {
      type: 'string',
      enum: ['good', 'glare', 'blur', 'tilt'],
    },
    confidence: {type: 'number'},
    diagnosticReason: {type: ['string', 'null']},
  },
  required: [
    'game',
    'cardName',
    'printed_set_code',
    'printed_card_number',
    'printed_copyright_year',
    'setCode',
    'collectorNumber',
    'rarity',
    'year',
    'finish',
    'language',
    'languageConfidence',
    'conditionEstimate',
    'imageQuality',
    'confidence',
  ],
} as const;

export const CARD_SCAN_JSON_SCHEMA = {
  type: 'object',
  properties: {
    game: {type: ['string', 'null']},
    cardName: {type: 'string'},
    setName: {type: ['string', 'null']},
    printed_set_code: {type: ['string', 'null']},
    printed_card_number: {type: ['string', 'null']},
    printed_copyright_year: {type: ['string', 'null']},
    raw_set_code: {type: ['string', 'null']},
    raw_collector_number: {type: ['string', 'null']},
    raw_set_total: {type: ['string', 'null']},
    raw_copyright_year: {type: ['string', 'null']},
    raw_set_symbol_description: {type: ['string', 'null']},
    set_identifier_zone: {type: ['string', 'null']},
    setCode: {type: ['string', 'null']},
    collectorNumber: {type: ['string', 'null']},
    rarity: {type: ['string', 'null']},
    year: {type: ['integer', 'null']},
    finish: {
      type: 'string',
      enum: ['normal', 'holo', 'reverse_holo', 'etched', 'unknown'],
    },
    language: {type: 'string'},
    languageConfidence: {type: 'number'},
    conditionEstimate: {type: 'string'},
    imageQuality: {type: 'string'},
    confidence: {type: 'number'},
    diagnosticReason: {type: 'string'},
    identifiersRead: {
      type: 'object',
      properties: {
        setSymbolDescription: {type: ['string', 'null']},
        setCodeLocation: {type: ['string', 'null']},
        rarityIndicatorDescription: {type: ['string', 'null']},
        copyrightLine: {type: ['string', 'null']},
        foilCueDescription: {type: ['string', 'null']},
      },
      required: [
        'setSymbolDescription',
        'setCodeLocation',
        'rarityIndicatorDescription',
        'copyrightLine',
        'foilCueDescription',
      ],
    },
  },
  required: [
    'game',
    'cardName',
    'setName',
    'printed_set_code',
    'printed_card_number',
    'printed_copyright_year',
    'setCode',
    'collectorNumber',
    'rarity',
    'year',
    'finish',
    'language',
    'languageConfidence',
    'conditionEstimate',
    'imageQuality',
    'confidence',
    'diagnosticReason',
    'identifiersRead',
  ],
} as const;

export {MAX_CONCURRENT_GEMINI_SCANS};

async function acquireConcurrencySlot(limit: number): Promise<() => void> {
  return acquireGeminiConcurrencySlot(limit);
}

function isRetryableRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const anyErr = err as {status?: number; code?: number; message?: string};
  if (
    anyErr.status === 429 ||
    anyErr.code === 429 ||
    (typeof anyErr.status === 'number' && anyErr.status >= 500 && anyErr.status < 600)
  ) {
    return true;
  }
  const msg = (anyErr.message ?? '').toLowerCase();
  return msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('rate limit');
}

export async function withAbortTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  ms: number,
  timeoutMessage: string,
  status = 504,
  parentSignal?: AbortSignal,
): Promise<T> {
  if (parentSignal?.aborted) {
    throw parentSignal.reason instanceof Error
      ? parentSignal.reason
      : new GeminiScannerError(timeoutMessage, status);
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onParentAbort = () => {
    controller.abort(
      parentSignal?.reason instanceof Error
        ? parentSignal.reason
        : new GeminiScannerError(timeoutMessage, status),
    );
  };
  parentSignal?.addEventListener('abort', onParentAbort, {once: true});

  try {
    return await Promise.race([
      task(controller.signal),
      new Promise<never>((_, reject) => {
        const rejectWithAbort = () => {
          const reason = controller.signal.reason;
          reject(reason instanceof Error ? reason : new GeminiScannerError(timeoutMessage, status));
        };
        controller.signal.addEventListener('abort', rejectWithAbort, {once: true});
        timer = setTimeout(() => {
          controller.abort(new GeminiScannerError(timeoutMessage, status));
        }, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

export function parseGeminiJsonSafely<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(unfenced) as T;
  } catch {
    throw new GeminiScannerError('Gemini returned malformed JSON for card recognition.', 502);
  }
}

export async function runWithConcurrencyAndBackoff<T>(
  task: () => Promise<T>,
  options?: {
    maxConcurrency?: number;
    maxRetries?: number;
    baseDelayMs?: number;
    sleepFn?: (ms: number) => Promise<void>;
    signal?: AbortSignal;
    retryOnError?: (err: unknown) => boolean;
  },
): Promise<T> {
  const maxConcurrency = options?.maxConcurrency ?? MAX_CONCURRENT_GEMINI_SCANS;
  const maxRetries = options?.maxRetries ?? 1;
  const baseDelayMs = options?.baseDelayMs ?? 300;
  const signal = options?.signal;
  const sleep =
    options?.sleepFn ??
    ((ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new GeminiScannerError('Operation aborted.', 504),
          );
          return;
        }
        const onAbort = () => {
          clearTimeout(timer);
          reject(
            signal?.reason instanceof Error
              ? signal.reason
              : new GeminiScannerError('Operation aborted.', 504),
          );
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, {once: true});
      }));

  const release = await acquireConcurrencySlot(maxConcurrency);
  try {
    let attempt = 0;
    while (true) {
      if (signal?.aborted) {
        throw signal.reason instanceof Error
          ? signal.reason
          : new GeminiScannerError('Operation aborted.', 504);
      }
      try {
        return await task();
      } catch (err) {
        const shouldRetry =
          isRetryableRateLimitError(err) || Boolean(options?.retryOnError?.(err));
        if (signal?.aborted || !shouldRetry || attempt >= maxRetries) {
          throw err;
        }
        const jitter = Math.floor(Math.random() * 120);
        const delayMs = Math.min(1000, baseDelayMs * Math.pow(2, attempt) + jitter);
        attempt += 1;
        await sleep(delayMs);
      }
    }
  } finally {
    release();
  }
}

export function normalizeConfidenceValue(raw: number | null | undefined): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  const normalized = num > 1 ? num / 100 : num;
  return Math.max(0, Math.min(1, Number(normalized.toFixed(4))));
}

export function isGoodImageQuality(imageQuality: string | null | undefined): boolean {
  const q = (imageQuality ?? '').trim().toLowerCase();
  return q === 'good' || q === 'clear' || q === 'sharp';
}

export function extractTokenUsage(
  usage?: GeminiPassCallResponse['usageMetadata'] | null,
): GeminiPassTokenUsage {
  if (!usage) {
    return {inputTokens: 0, outputTokens: 0, thoughtsTokens: 0};
  }
  const inputTokens = Number(
    usage.promptTokenCount ?? usage.total_input_tokens ?? usage.input_tokens ?? 0,
  );
  const outputTokens = Number(
    usage.candidatesTokenCount ?? usage.total_output_tokens ?? usage.output_tokens ?? 0,
  );
  const thoughtsTokens = Number(usage.thoughtsTokenCount ?? 0);
  return {
    inputTokens: Number.isFinite(inputTokens) && inputTokens > 0 ? Math.round(inputTokens) : 0,
    outputTokens: Number.isFinite(outputTokens) && outputTokens > 0 ? Math.round(outputTokens) : 0,
    thoughtsTokens:
      Number.isFinite(thoughtsTokens) && thoughtsTokens > 0 ? Math.round(thoughtsTokens) : 0,
  };
}

export function postProcessGeminiScanResult(
  raw: RawGeminiCardJson,
  catalogFinishes?: string[] | null,
  catalogMatch?: CatalogVerificationResult | null,
): GeminiCardScanResult {
  const identifiers: ScanIdentifiersRead = {
    setSymbolDescription:
      raw.identifiersRead?.setSymbolDescription ?? raw.raw_set_symbol_description ?? null,
    setCodeLocation: raw.identifiersRead?.setCodeLocation ?? raw.set_identifier_zone ?? null,
    rarityIndicatorDescription: raw.identifiersRead?.rarityIndicatorDescription ?? null,
    copyrightLine: raw.identifiersRead?.copyrightLine ?? raw.raw_copyright_year ?? null,
    foilCueDescription: raw.identifiersRead?.foilCueDescription ?? null,
  };

  const matchedRecord = catalogMatch?.matched ? catalogMatch.record : null;

  const game = matchedRecord
    ? matchedRecord.game
    : normalizeGameClassification({
        rawGame: raw.game,
        cardName: raw.cardName,
        setName: raw.setName,
        copyrightLine: identifiers.copyrightLine,
        setSymbolDescription: identifiers.setSymbolDescription,
      });

  const rawCombinedCollector =
    raw.collectorNumber?.trim() ||
    raw.printed_card_number?.trim() ||
    (raw.raw_collector_number?.trim() && raw.raw_set_total?.trim()
      ? `${raw.raw_collector_number.trim()}/${raw.raw_set_total.trim()}`
      : raw.raw_collector_number?.trim()) ||
    null;

  const localResolvedSet = !matchedRecord
    ? resolveSetFromRawExtraction({
        game,
        rawSetCode: raw.raw_set_code ?? raw.printed_set_code,
        rawCollectorNumber: raw.raw_collector_number ?? raw.printed_card_number,
        rawSetTotal: raw.raw_set_total,
        rawCopyrightYear: raw.raw_copyright_year ?? raw.printed_copyright_year,
        rawSetSymbolDescription: identifiers.setSymbolDescription,
        setCode: raw.setCode ?? raw.raw_set_code ?? raw.printed_set_code,
        setName: raw.setName,
        collectorNumber: rawCombinedCollector,
        year: typeof raw.year === 'number' && Number.isFinite(raw.year) ? raw.year : null,
      })
    : null;

  const resolvedSetName =
    matchedRecord?.setName ??
    (localResolvedSet?.isResolved
      ? localResolvedSet.setName
      : raw.setName
        ? raw.setName.trim()
        : null);
  const resolvedRarity = matchedRecord?.rarity ?? (raw.rarity ? raw.rarity.trim() : null);
  const rawYearMatch = (raw.raw_copyright_year ?? raw.printed_copyright_year ?? '').match(
    /(19\d{2}|20\d{2})/,
  );
  const resolvedYear =
    matchedRecord?.year ??
    (typeof raw.year === 'number' && Number.isFinite(raw.year)
      ? raw.year
      : rawYearMatch
        ? Number.parseInt(rawYearMatch[1], 10)
        : null);

  const mergedCatalogFinishes =
    catalogFinishes && catalogFinishes.length > 0
      ? catalogFinishes
      : matchedRecord?.validFinishes && matchedRecord.validFinishes.length > 0
        ? matchedRecord.validFinishes
        : matchedRecord?.allowedFinishes && matchedRecord.allowedFinishes.length > 0
          ? matchedRecord.allowedFinishes
          : null;

  const literalSetCodeNull = raw.printed_set_code === null && !raw.raw_set_code;
  const literalCardNumberNull =
    raw.printed_card_number === null && !raw.raw_collector_number;
  const resolvedSetCode =
    matchedRecord?.setCode ??
    (literalSetCodeNull
      ? null
      : localResolvedSet?.setCode ??
        (raw.setCode?.trim() || raw.raw_set_code?.trim() || raw.printed_set_code?.trim() || null));
  const resolvedCollectorNumber =
    matchedRecord?.collectorNumber ??
    (literalCardNumberNull ? null : rawCombinedCollector);

  let effectiveRawRarity = resolvedRarity;
  if (game === 'Final Fantasy TCG' && resolvedCollectorNumber) {
    const fftcgMap: Record<string, string> = {
      C: 'Common',
      R: 'Rare',
      H: 'Hero',
      L: 'Legend',
      S: 'Starter',
      B: 'Boss',
    };
    const upperCode = resolvedCollectorNumber.trim().toUpperCase();
    if (/^PR-\d+/i.test(upperCode) && !effectiveRawRarity) {
      effectiveRawRarity = 'Promo';
    } else {
      const suffixMatch = upperCode.match(/^\d+-\d+([CRHLSB])$/);
      if (suffixMatch) {
        const mapped = fftcgMap[suffixMatch[1]];
        if (
          mapped &&
          (!effectiveRawRarity ||
            effectiveRawRarity.trim().toUpperCase() === suffixMatch[1])
        ) {
          effectiveRawRarity = mapped;
        }
      }
    }
  }

  const decoded = decodeCardIdentifiers({
    game,
    rawRarity: effectiveRawRarity,
    rarityIndicatorDescription: identifiers.rarityIndicatorDescription,
    rawCollectorNumber: resolvedCollectorNumber,
    rawFinish: raw.finish,
    imageQuality: raw.imageQuality,
    cardName: matchedRecord?.cardName || raw.cardName || raw.player || null,
    catalogFinishes: mergedCatalogFinishes,
  });

  const finalRarity = sanitizeRarityValue(
    matchedRecord?.rarity,
    decoded.canonicalRarity ?? resolvedRarity,
  );
  const inferredExRarity =
    !finalRarity &&
    game === 'Pokémon' &&
    /\bex\b/.test((matchedRecord?.cardName || raw.cardName || '').trim())
      ? 'Double Rare'
      : finalRarity;
  const finishResolution = decoded.finishResolution;

  const confidence = normalizeConfidenceValue(raw.confidence);
  const normalizedLang = matchedRecord?.language
    ? normalizeLanguage(matchedRecord.language)
    : normalizeLanguage(raw.language);
  const rawLangConf = raw.languageConfidence;
  const languageConfidence =
    typeof rawLangConf === 'number' && Number.isFinite(rawLangConf)
      ? Math.max(0, Math.min(100, Math.round(rawLangConf <= 1 ? rawLangConf * 100 : rawLangConf)))
      : normalizedLang === 'UNKNOWN'
        ? 0
        : Math.round(confidence * 100);
  const cleanQuality = (raw.imageQuality || 'good').trim();
  const suppressVerboseReason =
    confidence >= 0.85 &&
    isGoodImageQuality(cleanQuality) &&
    !finishResolution.needsFinishReview &&
    !isLanguageUncertain(normalizedLang, languageConfidence);

  const reasonParts = suppressVerboseReason
    ? []
    : [raw.diagnosticReason?.trim(), finishResolution.reason].filter(Boolean);

  const hasSportsDetails =
    raw.player !== undefined ||
    raw.team !== undefined ||
    raw.sport !== undefined ||
    raw.brand !== undefined ||
    raw.rookie !== undefined ||
    raw.autograph !== undefined ||
    raw.serial_number !== undefined;

  const parsedCopyrightYear =
    raw.printed_copyright_year && /^\d{4}$/.test(raw.printed_copyright_year.trim())
      ? Number(raw.printed_copyright_year.trim())
      : null;

  return {
    game,
    cardName: (matchedRecord?.cardName || raw.cardName || raw.player || 'Unidentified Card').trim(),
    setName: resolvedSetName,
    setCode: resolvedSetCode,
    collectorNumber: decoded.collectorNumber,
    cardNumberNumerator: decoded.cardNumberNumerator,
    cardNumberDenominator: decoded.cardNumberDenominator,
    printedSetCode: raw.printed_set_code ?? null,
    printedCardNumber: raw.printed_card_number ?? null,
    printedCopyrightYear: raw.printed_copyright_year ?? null,
    rarity: inferredExRarity,
    finish: finishResolution.finish,
    allowedFinishes: finishResolution.allowedFinishes,
    ...(matchedRecord?.validFinishes?.length
      ? {validFinishes: matchedRecord.validFinishes}
      : {}),
    autoLocked: finishResolution.autoLocked,
    needsFinishReview: finishResolution.needsFinishReview,
    language: normalizedLang,
    languageConfidence,
    year: resolvedYear ?? parsedCopyrightYear,
    conditionEstimate: (raw.conditionEstimate || 'NM').trim(),
    imageQuality: cleanQuality,
    confidence,
    marketPrice: matchedRecord?.marketPrice ?? null,
    catalogVerified: Boolean(matchedRecord),
    verificationMethod: matchedRecord ? 'exact_match' : 'needs_review',
    officialImageUrl: matchedRecord?.imageUrl ?? null,
    identifiersRead: identifiers,
    diagnosticReason: reasonParts.join(' '),
    ...(hasSportsDetails
      ? {
          sportsDetails: {
            player: raw.player ?? null,
            team: raw.team ?? null,
            sport: raw.sport ?? null,
            brand: raw.brand ?? null,
            rookie: raw.rookie ?? null,
            autograph: raw.autograph ?? null,
            serialNumber: raw.serial_number ?? null,
          },
        }
      : {}),
  };
}

export const MULTIPLE_CHOICE_PASS2_INSTRUCTION = [
  'You are a precision trading card visual verification engine for DeckLedger.',
  'Compare the scanned card (and any cropped collector ROI strip) side-by-side against these numbered official candidates (1-N).',
  'Pay closest attention to the set symbol/code, collector number, regulation mark, copyright text, language, and border.',
  'Return the matching candidate number (1-N), your confidence score (0-1), and a brief plain-English reason—or null ("none") if none clearly match.',
].join('\n');

export const MULTIPLE_CHOICE_PASS2_JSON_SCHEMA = {
  type: 'object',
  properties: {
    selectedCandidateIndex: {type: ['integer', 'null']},
    confidence: {type: 'number'},
    reason: {type: 'string'},
  },
  required: ['selectedCandidateIndex', 'confidence', 'reason'],
} as const;

export interface MultipleChoicePass2Response {
  selectedCandidateIndex: number | null;
  confidence: number;
  reason: string;
}

export type MultipleChoicePassInvoker = (params: {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  parts: Array<{mimeType: string; base64Data: string; label?: string}>;
  temperature: number;
  schema: Record<string, unknown>;
}) => Promise<{rawJson: MultipleChoicePass2Response; usageMetadata?: GeminiPassCallResponse['usageMetadata']}>;

async function fetchCandidateThumbnailPart(
  url: string,
  parentSignal?: AbortSignal,
): Promise<{mimeType: string; base64Data: string; timedOut?: boolean} | null> {
  if (!url || typeof fetch !== 'function') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EXTERNAL_FETCH_TIMEOUT_MS);
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, {once: true});
  try {
    const res = await fetch(url, {signal: controller.signal});
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || 'image/webp';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 2_000_000) return null;
    return {
      mimeType: contentType.split(';')[0].trim(),
      base64Data: buf.toString('base64'),
    };
  } catch (err) {
    if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
      return {mimeType: '', base64Data: '', timedOut: true};
    }
    return null;
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

function buildPass2GameComparisonGuidance(game: string | null | undefined): string {
  const g = (game ?? '').toLowerCase();
  if (g.includes('magic')) {
    return 'Focus on bottom-left 3-letter set code + collector number + language, middle-right expansion symbol shape & color (Black=Common, Silver=Uncommon, Gold=Rare, Orange-Red=Mythic), promo/planeswalker stamps, and Borderless/Showcase/Extended Art/Foil-Etched frame.';
  }
  if (g.includes('yugioh') || g.includes('yu-gi-oh')) {
    return 'Focus ROI checks on the right-side set code directly below the art box (e.g., LOB-EN005, SDY-046), the Edition text (1st Edition, Limited Edition, or blank for Unlimited), and holofoil pattern (Super=holo art only, Ultra=holo art+gold name, Secret=diagonal sparkle+silver/rainbow name, QCR/Starlight=full-card grid sheen+stamp, Ghost=washed-out 3D holo).';
  }
  if (g.includes('lorcana')) {
    return 'Focus on bottom-left collector number/set total + set number, bottom-center rarity ink symbol, and Cold Foil vs Non-Foil vs Enchanted rainbow full-art.';
  }
  if (g.includes('one piece')) {
    return 'Focus on bottom-right card code (e.g., OP05-042, ST01-001), rarity code (C/UC/R/SR/SEC/L/SP), and star icon above rarity / Parallel / Alt-Art / Manga Rare bleed.';
  }
  if (g.includes('flesh')) {
    return 'Focus on bottom-center set+collector code (e.g., WTR001), edition dot/stamp, top color pitch strip (Red/Yellow/Blue), and Cold Foil vs Rainbow Foil vs Normal.';
  }
  if (g.includes('sports')) {
    return 'Focus on player name, team, year, brand/set, card number, RC/Auto/Patch/Relic badges, serial (/99, /25, 1/1), and Refractor/Prizm/Chrome parallel color.';
  }
  if (g.includes('naruto')) {
    return 'Focus ROI on the printed card ID / collector number (e.g., N-001, J-042, N-PR001), edition/series mark (1st Edition, PR, TP, or set symbol), and foil/gold-stamp cues (Common/Uncommon matte, Rare foil name/art, Super Rare full holo, or Gold-stamped seal/title).';
  }
  if (isDbsGame(game)) {
    return 'Focus ROI on the printed card ID (e.g., BT1-001, FB01-001, SD1-001, FS01-001), printed rarity code (C/UC/R/SR/SPR/SCR/L/PR), and alternate-art/parallel/box-topper cues (★ star icon beside rarity, full-bleed alt illustration, gold-stamped SPR, textured SCR, or Box Topper stamp).';
  }
  if (g.includes('digimon')) {
    return 'Focus ROI on the printed card number (e.g., BT14-012, BT4-016, EX1-001), rarity code (C/U/R/SR/SEC/P), and alternate-art cues (Standard frame vs. Alternate Art / Parallel / Box Topper / Foil / Textured treatment).';
  }
  if (g.includes('star wars') || g.includes('riftbound')) {
    return 'Focus on the printed alphanumeric card ID (e.g., SOR 001/252), Hyperspace/Showcase/Alt-Art/Box Topper cues, and foil/parallel texture.';
  }
  return 'Pay closest attention to the set symbol/code, collector number, copyright text, language, and border/foil cues.';
}

export async function runSideBySideVisualChoicePass2(params: {
  scanCrops: ValidatedCropInput[];
  candidates: CandidatePrinting[];
  game: string | null;
  cardName: string;
  sanityCheckReason?: string | null;
  correctionHints?: string;
  pass1Confidence?: number | null;
  pass1Rarity?: string | null;
  pass1Finish?: string | null;
  pass1CardNumber?: string | null;
  pass1Variant?: string | null;
  needsFinishReview?: boolean | null;
  setIdentifierZone?: string | null;
  rawSetCode?: string | null;
  rawSetTotal?: string | null;
  setSymbolDescription?: string | null;
  year?: number | null;
  yugiohReferencesDir?: string;
  fabReferencesDir?: string;
  narutoReferencesDir?: string;
  digimonReferencesDir?: string;
  dbsReferencesDir?: string;
  model?: string;
  invoker?: MultipleChoicePassInvoker;
  imageDownloadTimeoutMs?: number;
  pass2TimeoutMs?: number;
}): Promise<{
  selectedCandidate: CandidatePrinting | null;
  selectedIndex: number | null;
  confidence: number;
  reason: string;
  usage: GeminiPassTokenUsage;
  skippedPass2?: boolean;
}> {
  const candidates = params.candidates.slice(0, 5);
  if (candidates.length === 0) {
    return {
      selectedCandidate: null,
      selectedIndex: null,
      confidence: 0,
      reason: 'No catalog candidates available for comparison.',
      usage: {inputTokens: 0, outputTokens: 0, thoughtsTokens: 0},
    };
  }

  if (isDigimonGame(params.game)) {
    const digimonBypass = shouldShortCircuitDigimonPass2({
      pass1Confidence: params.pass1Confidence,
      pass1CardNumber: params.pass1CardNumber,
      pass1Variant: params.pass1Variant ?? params.pass1Finish,
      pass1Rarity: params.pass1Rarity,
      sanityCheckReason: params.sanityCheckReason,
      candidates,
    });
    if (digimonBypass.shortCircuit && digimonBypass.selectedCandidate) {
      return {
        selectedCandidate: digimonBypass.selectedCandidate,
        selectedIndex: digimonBypass.selectedIndex,
        confidence: params.pass1Confidence ?? 0.95,
        reason: digimonBypass.reason,
        usage: {inputTokens: 0, outputTokens: 0, thoughtsTokens: 0},
        skippedPass2: true,
      };
    }
  }

  const isDbs = isDbsGame(params.game);
  const attachDbsRefs = isDbs
    ? shouldAttachDbsReferencesInPass2({
        confidence: params.pass1Confidence,
        rarity: params.pass1Rarity,
        finish: params.pass1Finish ?? candidates[0]?.finish,
        needsFinishReview: params.needsFinishReview,
        sanityCheckReason: params.sanityCheckReason,
        candidateRarities: candidates.map((c) => c.rarity),
        candidateFinishes: candidates.map((c) => c.finish),
      })
    : false;

  if (
    isDbs &&
    !attachDbsRefs &&
    candidates.length === 1 &&
    (params.pass1Confidence ?? 0) >= 0.9
  ) {
    return {
      selectedCandidate: candidates[0],
      selectedIndex: 1,
      confidence: params.pass1Confidence ?? 0.9,
      reason: 'Short-circuited Pass 2 on exact high-confidence Dragon Ball Super match.',
      usage: {inputTokens: 0, outputTokens: 0, thoughtsTokens: 0},
      skippedPass2: true,
    };
  }

  const imageDownloadTimeoutMs =
    params.imageDownloadTimeoutMs ?? PASS2_IMAGE_DOWNLOAD_TIMEOUT_MS;
  const pass2TimeoutMs = params.pass2TimeoutMs ?? PASS2_TIMEOUT_MS;
  const isPokemon = (params.game ?? '').toLowerCase().includes('pok');
  const hasCandidateImages = candidates.some((c) => Boolean(c.imageUrl));

  const imageDownloadStartMs = Date.now();
  let imageDownloadTimedOut = false;
  const imgController = new AbortController();
  const imgTimer = setTimeout(() => {
    imageDownloadTimedOut = true;
    imgController.abort();
  }, imageDownloadTimeoutMs);

  let thumbs: Array<{mimeType: string; base64Data: string; timedOut?: boolean} | null>;
  try {
    thumbs = await Promise.race([
      Promise.all(
        candidates.map((c) =>
          c.imageUrl
            ? fetchCandidateThumbnailPart(c.imageUrl, imgController.signal)
            : Promise.resolve(null),
        ),
      ),
      new Promise<Array<null>>((resolve) => {
        imgController.signal.addEventListener(
          'abort',
          () => resolve(candidates.map(() => null)),
          {once: true},
        );
      }),
    ]);
  } finally {
    clearTimeout(imgTimer);
  }
  const imageDownloadElapsedMs = Date.now() - imageDownloadStartMs;
  const anyThumbTimedOut = thumbs.some((t) => t?.timedOut);
  if (
    hasCandidateImages &&
    (imageDownloadTimedOut || anyThumbTimedOut || imageDownloadElapsedMs > imageDownloadTimeoutMs)
  ) {
    console.warn('[DeckLedger:VisualChoicePass2] skipping Pass 2 — candidate image download timed out', {
      imageDownloadElapsedMs,
      imageDownloadTimeoutMs,
    });
    return {
      selectedCandidate: null,
      selectedIndex: null,
      confidence: 0,
      reason: 'Needs Review — Slow response',
      usage: {inputTokens: 0, outputTokens: 0, thoughtsTokens: 0},
      skippedPass2: true,
    };
  }
  const validThumbs = thumbs.map((t) => (t && !t.timedOut && t.base64Data ? t : null));
  const isMtg =
    (params.game ?? '').toLowerCase().includes('magic') ||
    (params.game ?? '').toLowerCase() === 'mtg';
  const isYugioh = isYugiohGame(params.game);
  const vintageSymbolParts = isPokemon
    ? await Promise.all(
        candidates.map(async (c) => {
          const isVintage =
            (typeof c.year === 'number' && c.year < 2023) ||
            !c.setCode ||
            c.setCode.length > 4;
          if (!isVintage) return null;
          const sym = findPokemonSetSymbol(c.setName, c.year);
          return sym ? loadPokemonSymbolBase64(sym.filename) : null;
        }),
      )
    : isMtg
      ? await Promise.all(
          candidates.map(async (c) => {
            if (
              !shouldAttachMtgSymbolInPass2({
                setCode: c.setCode,
                year: c.year,
                collectorNumber: c.collectorNumber,
              })
            ) {
              return null;
            }
            const sym = findMtgSetSymbol(c.setCode || c.setName, c.year);
            if (!sym) return null;
            const loaded = await loadMtgSymbolData(sym.filename);
            if (!loaded) return null;
            // Only attach rasterized PNG/JPEG/WebP to Gemini Vision (never raw image/svg+xml)
            if (loaded.mimeType === 'image/png') {
              return {mimeType: loaded.mimeType, base64Data: loaded.base64Data};
            }
            return null;
          }),
        )
      : candidates.map(() => null);

  const yugiohReferenceParts: Array<{
    label: string;
    description: string;
    mimeType: string;
    base64Data: string;
  }> = [];
  if (
    isYugioh &&
    shouldAttachYugiohReferencesInPass2({
      confidence: params.pass1Confidence,
      rarity: params.pass1Rarity,
      sanityCheckReason: params.sanityCheckReason,
      candidateRarities: candidates.map((c) => c.rarity),
    })
  ) {
    const hintLabels = [
      params.pass1Rarity ?? '',
      params.sanityCheckReason ?? '',
      ...candidates.map((c) => c.rarity ?? ''),
    ].filter(Boolean);
    const refCandidates = await getYugiohRarityReferenceCandidates(
      hintLabels,
      5,
      params.yugiohReferencesDir,
    );
    const loadedRefs = await Promise.all(
      refCandidates.map((ref) =>
        loadYugiohReferenceBase64(ref.filename, params.yugiohReferencesDir),
      ),
    );
    refCandidates.forEach((ref, idx) => {
      const loaded = loadedRefs[idx];
      if (!loaded) return;
      const refNum = yugiohReferenceParts.length + 1;
      yugiohReferenceParts.push({
        label: `CANDIDATE_${refNum}_REFERENCE`,
        description: `${ref.rarityLabel} (${ref.editionOrCue}): ${ref.visualCue}`,
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
      });
    });
  }

  const parts: Array<{mimeType: string; base64Data: string; label?: string}> = [];
  const targetedCrops = selectCropsForSetIdentifierZone(
    params.scanCrops,
    params.setIdentifierZone,
    params.game,
  );
  for (const crop of targetedCrops) {
    parts.push({
      mimeType: crop.mimeType,
      base64Data: crop.base64Data,
      label: `SCANNED_CARD (${crop.region})`,
    });
  }
  const hasExistingSymbolParts = vintageSymbolParts.some(Boolean);
  const localSymbolCandidates = !hasExistingSymbolParts
    ? await loadPass2LocalSymbolCandidates({
        game: params.game,
        year: params.year,
        setTotal: params.rawSetTotal,
        rawSetCode: params.rawSetCode,
        setSymbolDescription: params.setSymbolDescription,
        limit: 5,
      })
    : [];
  const localSymbolLines: string[] = [];
  localSymbolCandidates.slice(0, 5).forEach((sym, idx) => {
    const num = idx + 1;
    parts.push({
      mimeType: sym.mimeType,
      base64Data: sym.base64Data,
      label: `LOCAL_SYMBOL_REF_${num} (${sym.label})`,
    });
    localSymbolLines.push(
      `- LOCAL_SYMBOL_REF_${num}: ${sym.label}${sym.setCode ? ` (${sym.setCode})` : ''} [${sym.filename}]`,
    );
  });
  if (localSymbolCandidates.length > 0 || params.setIdentifierZone) {
    console.info('[DeckLedger:Pass2SymbolCompare]', {
      game: params.game,
      setIdentifierZone: params.setIdentifierZone ?? 'default',
      cropsSent: targetedCrops.map((c) => c.region),
      localAssetsCompared: localSymbolCandidates.map((s) => s.filename),
    });
  }
  for (const refPart of yugiohReferenceParts) {
    parts.push({
      mimeType: refPart.mimeType,
      base64Data: refPart.base64Data,
      label: refPart.label,
    });
  }

  const candidateLines = candidates.map((c, idx) => {
    const num = idx + 1;
    const thumb = validThumbs[idx];
    const symPart = vintageSymbolParts[idx];
    if (thumb) {
      parts.push({
        mimeType: thumb.mimeType,
        base64Data: thumb.base64Data,
        label: `CANDIDATE_${num}`,
      });
    }
    if (symPart) {
      parts.push({
        mimeType: symPart.mimeType,
        base64Data: symPart.base64Data,
        label: `CANDIDATE_${num}_SET_SYMBOL`,
      });
    }
    return `Candidate ${num}: ${c.cardName} | Set: ${c.setName} (${c.setCode}) | #${c.collectorNumber} | Rarity: ${c.rarity ?? 'Unknown'} | Lang: ${c.language ?? 'EN'} | Year: ${c.year ?? 'Unknown'}${thumb ? ' [Image attached]' : ''}${symPart ? ' [Set Symbol attached]' : ''}`;
  });

  const gameGuidance = buildPass2GameComparisonGuidance(params.game);
  const isLorcana = (params.game ?? '').toLowerCase().includes('lorcana');
  const lorcanaRefAttachments = isLorcana &&
    shouldAttachLorcanaPass2References({
      setCode: candidates[0]?.setCode,
      collectorNumber: candidates[0]?.collectorNumber,
      finish: candidates[0]?.finish,
      rarity: candidates[0]?.rarity,
    })
    ? await getLorcanaReferenceCandidates({rarity: candidates[0]?.rarity, finish: candidates[0]?.finish}, 5)
    : [];

  for (const ref of lorcanaRefAttachments) {
    const loaded = await loadLorcanaReferenceBase64(ref.filename);
    if (loaded) {
      parts.push({
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
        label: `LORCANA_REF (${ref.rarityLabel} / ${ref.finishLabel})`,
      });
    }
  }

  const isFab =
    (params.game ?? '').toLowerCase().includes('flesh') ||
    (params.game ?? '').toLowerCase() === 'fab';
  const fabReferenceParts: Array<{
    label: string;
    description: string;
    mimeType: string;
    base64Data: string;
  }> = [];
  if (
    isFab &&
    shouldAttachFabReferencesInPass2({
      confidence: params.pass1Confidence,
      finish: params.pass1Finish ?? candidates[0]?.finish,
      needsFinishReview: params.needsFinishReview,
      sanityCheckReason: params.sanityCheckReason,
      candidateFinishes: candidates.map((c) => c.finish),
    })
  ) {
    const fabHints = [
      params.pass1Finish ?? '',
      params.sanityCheckReason ?? '',
      ...candidates.map((c) => c.finish ?? ''),
    ].filter(Boolean);
    const fabRefs = await getFabReferenceCandidates(fabHints, 5, params.fabReferencesDir);
    const loadedFabRefs = await Promise.all(
      fabRefs.map((ref) => loadFabReferenceBase64(ref.filename, params.fabReferencesDir)),
    );
    fabRefs.forEach((ref, idx) => {
      const loaded = loadedFabRefs[idx];
      if (!loaded) return;
      const refNum = fabReferenceParts.length + 1;
      fabReferenceParts.push({
        label: `FAB_REF_${refNum}`,
        description: `${ref.label} (${ref.cueType}): ${ref.visualCue}`,
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
      });
      parts.push({
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
        label: `FAB_REF_${refNum} (${ref.label})`,
      });
    });
  }

  const narutoReferenceParts: Array<{
    label: string;
    description: string;
    mimeType: string;
    base64Data: string;
  }> = [];
  if (
    isNarutoGame(params.game) &&
    shouldAttachNarutoPass2References({
      confidence: params.pass1Confidence,
      rarity: params.pass1Rarity ?? candidates[0]?.rarity,
      finish: params.pass1Finish ?? candidates[0]?.finish,
      needsFinishReview: params.needsFinishReview,
      sanityCheckReason: params.sanityCheckReason,
    })
  ) {
    const narutoRefs = await getNarutoReferenceCandidates(
      {
        rarity: params.pass1Rarity ?? candidates[0]?.rarity,
        finish: params.pass1Finish ?? candidates[0]?.finish,
        edition: params.sanityCheckReason,
      },
      5,
      params.narutoReferencesDir,
    );
    const loadedNarutoRefs = await Promise.all(
      narutoRefs.map((ref) =>
        loadNarutoReferenceBase64(ref.filename, params.narutoReferencesDir),
      ),
    );
    narutoRefs.forEach((ref, idx) => {
      const loaded = loadedNarutoRefs[idx];
      if (!loaded) return;
      const refNum = narutoReferenceParts.length + 1;
      narutoReferenceParts.push({
        label: `NARUTO_REF_${refNum}`,
        description: `${ref.rarityLabel} (${ref.variantCue}): ${ref.visualCue}`,
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
      });
      parts.push({
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
        label: `NARUTO_REF_${refNum} (${ref.rarityLabel})`,
      });
    });
  }

  const digimonReferenceParts: Array<{
    label: string;
    description: string;
    mimeType: string;
    base64Data: string;
  }> = [];
  if (
    isDigimonGame(params.game) &&
    shouldAttachDigimonReferencesInPass2({
      confidence: params.pass1Confidence,
      variant: params.pass1Variant ?? params.pass1Finish,
      rarity: params.pass1Rarity,
      sanityCheckReason: params.sanityCheckReason,
      candidateVariants: candidates.map((c) => c.finish ?? c.rarity),
    })
  ) {
    const digimonHints = [
      params.pass1Variant ?? '',
      params.pass1Finish ?? '',
      params.pass1Rarity ?? '',
      params.sanityCheckReason ?? '',
      ...candidates.map((c) => c.finish ?? c.rarity ?? ''),
    ].filter(Boolean);
    const digimonRefs = await getDigimonReferenceCandidates(
      digimonHints,
      5,
      params.digimonReferencesDir,
    );
    const loadedDigimonRefs = await Promise.all(
      digimonRefs.map((ref) =>
        loadDigimonReferenceBase64(ref.filename, params.digimonReferencesDir),
      ),
    );
    digimonRefs.forEach((ref, idx) => {
      const loaded = loadedDigimonRefs[idx];
      if (!loaded) return;
      const refNum = digimonReferenceParts.length + 1;
      digimonReferenceParts.push({
        label: `DIGIMON_REF_${refNum}`,
        description: `${ref.variantLabel} (${ref.cueType}): ${ref.visualCue}`,
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
      });
      parts.push({
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
        label: `DIGIMON_REF_${refNum} (${ref.variantLabel})`,
      });
    });
  }

  const yugiohRefLines =
    yugiohReferenceParts.length > 0
      ? [
          'Foil/Edition Reference Crops Attached:',
          ...yugiohReferenceParts.map((r) => `- ${r.label}: ${r.description}`),
        ]
      : [];
  const fabRefLines =
    fabReferenceParts.length > 0
      ? [
          'FaB Foil/Edition Reference Crops Attached:',
          ...fabReferenceParts.map((r) => `- ${r.label}: ${r.description}`),
        ]
      : [];

  const isOnePiece = isOnePieceGame(params.game);
  const onepieceReferenceParts: Array<{
    label: string;
    description: string;
    mimeType: string;
    base64Data: string;
  }> = [];
  if (
    isOnePiece &&
    shouldAttachOnePieceReferencesInPass2({
      rarity: params.pass1Rarity ?? candidates[0]?.rarity,
      variant: candidates[0]?.finish,
      sanityCheckReason: params.sanityCheckReason,
      confidence: params.pass1Confidence,
    })
  ) {
    const opRefs = getOnePieceReferenceCandidates(
      {
        rarity: params.pass1Rarity ?? candidates[0]?.rarity,
        variant: candidates[0]?.finish,
        cardName: params.cardName,
        reason: params.sanityCheckReason,
      },
      5,
    );
    const loadedOpRefs = await Promise.all(
      opRefs.map((ref) => loadOnePieceReferenceBase64(ref.filename)),
    );
    opRefs.forEach((ref, idx) => {
      const loaded = loadedOpRefs[idx];
      if (!loaded) return;
      const refNum = onepieceReferenceParts.length + 1;
      onepieceReferenceParts.push({
        label: `ONEPIECE_REF_${refNum}`,
        description: `${ref.rarityLabel} (${ref.variantCue}): ${ref.visualCue}`,
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
      });
      parts.push({
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
        label: `ONEPIECE_REF_${refNum} (${ref.rarityLabel})`,
      });
    });
  }
  const onepieceRefLines =
    onepieceReferenceParts.length > 0
      ? [
          'One Piece Parallel / Alt-Art / Manga Rare Reference Crops Attached:',
          ...onepieceReferenceParts.map((r) => `- ${r.label}: ${r.description}`),
        ]
      : [];

  const dbsReferenceParts: Array<{
    label: string;
    description: string;
    mimeType: string;
    base64Data: string;
  }> = [];
  if (isDbs && attachDbsRefs) {
    const dbsHints = [
      params.pass1Rarity ?? '',
      params.pass1Finish ?? '',
      params.sanityCheckReason ?? '',
      ...candidates.map((c) => c.rarity ?? ''),
      ...candidates.map((c) => c.finish ?? ''),
    ].filter(Boolean);
    const dbsRefs = await getDbsReferenceCandidates(dbsHints, 5, params.dbsReferencesDir);
    const loadedDbsRefs = await Promise.all(
      dbsRefs.map((ref) => loadDbsReferenceBase64(ref.filename, params.dbsReferencesDir)),
    );
    dbsRefs.forEach((ref, idx) => {
      const loaded = loadedDbsRefs[idx];
      if (!loaded) return;
      const refNum = dbsReferenceParts.length + 1;
      dbsReferenceParts.push({
        label: `DBS_REF_${refNum}`,
        description: `${ref.rarityLabel} (${ref.variantCue}): ${ref.visualCue}`,
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
      });
      parts.push({
        mimeType: loaded.mimeType,
        base64Data: loaded.base64Data,
        label: `DBS_REF_${refNum} (${ref.rarityLabel})`,
      });
    });
  }

  const dbsRefLines =
    dbsReferenceParts.length > 0
      ? [
          'DBS Reference Crops Attached:',
          ...dbsReferenceParts.map((r) => `- ${r.label}: ${r.description}`),
        ]
      : [];

  const narutoRefLines =
    narutoReferenceParts.length > 0
      ? [
          'Naruto Rarity/Foil/Edition Reference Crops Attached:',
          ...narutoReferenceParts.map((r) => `- ${r.label}: ${r.description}`),
        ]
      : [];
  const digimonRefLines =
    digimonReferenceParts.length > 0
      ? [
          'Digimon Alt-Art / Finish Reference Crops Attached:',
          ...digimonReferenceParts.map((r) => `- ${r.label}: ${r.description}`),
        ]
      : [];

  const localSymbolRefLines =
    localSymbolLines.length > 0
      ? [
          'Local Reference Set Symbols Attached (compare side-by-side against cropped card symbol):',
          ...localSymbolLines,
        ]
      : [];

  const userPrompt = [
    `Game: ${params.game ?? 'Unknown'} | Pass 1 Name: ${params.cardName}`,
    gameGuidance,
    params.sanityCheckReason ? `Trigger: ${params.sanityCheckReason}` : '',
    params.correctionHints ? params.correctionHints : '',
    ...yugiohRefLines,
    ...fabRefLines,
    ...onepieceRefLines,
    ...narutoRefLines,
    ...dbsRefLines,
    ...digimonRefLines,
    ...localSymbolRefLines,
    'Numbered Official Candidates:',
    ...candidateLines,
    'Return selectedCandidateIndex (1..N, or null if none clearly match), confidence (0-1), and reason.',
  ]
    .filter(Boolean)
    .join('\n');

  const model = params.model ?? getGeminiPass2Model();
  const invoker: MultipleChoicePassInvoker =
    params.invoker ??
    (async (req) => {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) {
        throw new GeminiScannerError(
          'GEMINI_API_KEY is not configured on the server. Add your Gemini API key in Settings > Secrets.',
          500,
        );
      }
      const {GoogleGenAI} = await import('@google/genai');
      const ai = new GoogleGenAI({apiKey});
      const contentParts: Array<Record<string, unknown>> = [{text: req.userPrompt}];
      for (const p of req.parts) {
        if (p.label) contentParts.push({text: p.label});
        contentParts.push({
          inlineData: {mimeType: p.mimeType, data: p.base64Data},
        });
      }
      const response = await runWithConcurrencyAndBackoff(
        () =>
          withAbortTimeout(
            (signal) =>
              ai.models.generateContent({
                model: req.model,
                contents: [{role: 'user', parts: contentParts}],
                config: {
                  systemInstruction: req.systemInstruction,
                  temperature: req.temperature,
                  responseMimeType: 'application/json',
                  responseJsonSchema: req.schema,
                  abortSignal: signal,
                },
              }),
            Math.max(1_000, pass2TimeoutMs - imageDownloadElapsedMs),
            'Pass 2 visual verification timed out.',
            504,
          ),
        {
          maxConcurrency: MAX_CONCURRENT_GEMINI_SCANS,
          maxRetries: 1,
        },
      );
      const parsed = JSON.parse(response.text || '{}') as MultipleChoicePass2Response;
      return {
        rawJson: parsed,
        usageMetadata: response.usageMetadata as GeminiPassCallResponse['usageMetadata'],
      };
    });

  const res = await invoker({
    model,
    systemInstruction: MULTIPLE_CHOICE_PASS2_INSTRUCTION,
    userPrompt,
    parts,
    temperature: 0,
    schema: MULTIPLE_CHOICE_PASS2_JSON_SCHEMA as unknown as Record<string, unknown>,
  });

  const usage = extractTokenUsage(res.usageMetadata);
  const idx = res.rawJson.selectedCandidateIndex;
  const conf = normalizeConfidenceValue(res.rawJson.confidence);
  const validIdx =
    typeof idx === 'number' && Number.isInteger(idx) && idx >= 1 && idx <= candidates.length
      ? idx
      : null;

  if (validIdx !== null && conf >= 0.8) {
    return {
      selectedCandidate: candidates[validIdx - 1],
      selectedIndex: validIdx,
      confidence: conf,
      reason: res.rawJson.reason || 'Matched official candidate visually.',
      usage,
    };
  }

  return {
    selectedCandidate: null,
    selectedIndex: validIdx,
    confidence: conf,
    reason: res.rawJson.reason || 'No official candidate matched with >= 0.80 confidence.',
    usage,
  };
}

/**
 * Runs an async operation with a soft timeout. If the promise does not settle within `ms`,
 * logs a warning and resolves to `fallback` instead of throwing.
 */
export async function withSoftTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => {
          console.warn(`[DeckLedger:SoftTimeout] ${label} timed out after ${ms}ms; using fallback`);
          resolve(fallback);
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Shared deterministic catalog sanity check + canonical overwrite + side-by-side Pass 2
 * multiple-choice verification used by both /api/scan and /api/scans/upload.
 */
export async function resolveCatalogAndVisualVerification(params: {
  result: GeminiCardScanResult;
  crops: ValidatedCropInput[];
  catalogFinishes?: string[];
  supabase?: Parameters<typeof findCandidatePrintingsByName>[0]['supabase'];
  route: string;
  scanItemId?: string;
  visualChoiceInvoker?: MultipleChoicePassInvoker;
  visualTieBreakerInvoker?: VisualTieBreakerInvoker;
  visualTieBreakerFetch?: typeof fetch;
  visualTieBreakerModel?: string;
  catalogTimeoutMs?: number;
  pass2TimeoutMs?: number;
}): Promise<{
  result: GeminiCardScanResult;
  catalogVerification: CatalogVerificationResult;
  candidatePrintings: CandidatePrinting[];
  timings: {
    catalogAndSanityMs: number;
    pass2VisualChoiceMs: number;
  };
}> {
  const catalogTimeoutMs = params.catalogTimeoutMs ?? EXTERNAL_FETCH_TIMEOUT_MS;
  const pass2TimeoutMs = params.pass2TimeoutMs ?? PASS2_TIMEOUT_MS;
  const catalogStartMs = Date.now();
  let pass2VisualChoiceMs = 0;

  const normalizedOcrCollector = params.result.collectorNumber
    ? normalizeGameCodeOcrLookalikes(params.result.game, params.result.collectorNumber)
    : null;

  const rawColNum = normalizedOcrCollector || params.result.collectorNumber;
  const cleanedColNum = rawColNum ? cleanCollectorNumber(rawColNum) || null : null;
  const cleanedCardName =
    stripTrailingCollectorNumber(params.result.cardName) || params.result.cardName;
  const rawSetCodeUpper = params.result.setCode?.trim().toUpperCase() || null;
  const canonicalSetCode = rawSetCodeUpper === 'C864' ? '30C' : params.result.setCode;

  let current = {
    ...params.result,
    cardName: cleanedCardName,
    setCode: canonicalSetCode,
    setName: params.result.setName ? stripTrailingSetCode(params.result.setName) : null,
    collectorNumber: cleanedColNum,
    rarity: sanitizeRarityValue(params.result.rarity),
  };

  if (current.game.toLowerCase().includes('magic')) {
    const mtgCheck = validateMtgSymbolColorRarity(
      current.identifiersRead?.setSymbolDescription,
      current.rarity,
    );
    if (!current.rarity && mtgCheck.inferredRarity) {
      current = {...current, rarity: mtgCheck.inferredRarity};
    }
  }
  if (current.game.toLowerCase().includes('lorcana')) {
    const lorcanaSet = findLorcanaSet(current.setCode || current.setName || current.collectorNumber);
    if (lorcanaSet) {
      current = {
        ...current,
        setCode: lorcanaSet.code || current.setCode,
        setName: current.setName || lorcanaSet.name,
      };
    }
  }
  if (current.game.toLowerCase().includes('flesh')) {
    const fabSet = findFabSetByCode(current.setCode || current.collectorNumber);
    if (fabSet) {
      current = {
        ...current,
        setCode: fabSet.set_code || current.setCode,
        setName: current.setName || fabSet.name,
      };
    }
  }

  console.info('[DeckLedger:ScanPipeline] Pass 1 raw', {
    route: params.route,
    scanItemId: params.scanItemId ?? null,
    game: current.game,
    name: current.cardName,
    setCode: current.setCode,
    collectorNumber: current.collectorNumber,
    language: current.language,
    finish: current.finish,
    confidence: current.confidence,
  });

  const catalogFallback: CatalogVerificationResult = {
    matched: false,
    source: 'none',
    record: null,
    mismatchReason: null,
    priceStale: false,
  };

  let catalogVerification = await withSoftTimeout(
    verifyCardAgainstCatalog({
      game: current.game,
      setCode: current.setCode,
      collectorNumber: current.collectorNumber,
      cardName: current.cardName,
      setName: current.setName,
      rarity: current.rarity,
      language: current.language,
    }),
    catalogTimeoutMs,
    catalogFallback,
    'verifyCardAgainstCatalog',
  );

  // 1b. Era & vintage copyright/denominator cross-check
  const eraCheck = validateEraAndReprintCrossCheck({
    game: current.game,
    setCode: current.setCode,
    collectorNumber: current.collectorNumber,
    releaseYear: current.year,
    regulationMark: current.identifiersRead?.setSymbolDescription,
  });
  if (!eraCheck.passed && eraCheck.suggestedSetCode) {
    const correctedAttempt = await withSoftTimeout(
      verifyCardAgainstCatalog({
        game: current.game,
        setCode: eraCheck.suggestedSetCode,
        collectorNumber: current.collectorNumber,
        cardName: current.cardName,
        setName: current.setName,
        rarity: current.rarity,
        language: current.language,
      }),
      catalogTimeoutMs,
      catalogFallback,
      'verifyCardAgainstCatalog(eraSuggested)',
    );
    if (correctedAttempt.matched) {
      catalogVerification = correctedAttempt;
    }
  }

  // 1c. Short-circuit when cardName + collectorNumber uniquely identifies 1 printing
  if (!catalogVerification.matched && eraCheck.passed) {
    const uniqueMatch = await withSoftTimeout(
      findUniqueCatalogMatchByNameAndNumber({
        game: current.game,
        cardName: current.cardName,
        collectorNumber: current.collectorNumber,
        supabase: params.supabase,
      }),
      4_000,
      null,
      'findUniqueCatalogMatchByNameAndNumber',
    );
    if (uniqueMatch) {
      catalogVerification = {
        matched: true,
        source: 'local_catalog',
        record: uniqueMatch,
        mismatchReason: null,
        priceStale: false,
      };
    }
  }

  const sanityCheck = validateCatalogSanityCheck({
    game: current.game,
    setCode: !eraCheck.passed && !eraCheck.suggestedSetCode ? null : current.setCode,
    collectorNumber: current.collectorNumber,
    language: current.language,
    languageConfidence: current.languageConfidence,
    hasNonLatinTextHint:
      current.language !== 'EN' &&
      current.language !== 'JP' &&
      current.language !== 'UNKNOWN'
        ? true
        : current.language === 'JP'
          ? (current.languageConfidence ?? 0) >= 85 && current.setCode !== 'SV6A'
          : false,
    catalogMatch: catalogVerification,
  });

  console.info('[DeckLedger:SanityCheck]', {
    route: params.route,
    scanItemId: params.scanItemId ?? null,
    game: current.game,
    passed: sanityCheck.passed && eraCheck.passed,
    reason: !eraCheck.passed ? eraCheck.reason : sanityCheck.reason,
    diagnosticCategory: classifyScanDiagnosticCategory(
      !eraCheck.passed ? eraCheck.reason : sanityCheck.reason,
    ),
    sanitizedSetCode: sanityCheck.sanitizedSetCode,
    sanitizedLanguage: sanityCheck.sanitizedLanguage,
  });

  if (
    catalogVerification.matched &&
    catalogVerification.record &&
    sanityCheck.passed &&
    current.confidence >= 0.9
  ) {
    const rec = catalogVerification.record;
    const parsedNum = parseCollectorNumber(rec.collectorNumber || current.collectorNumber);
    const resolvedRarity = sanitizeRarityValue(current.rarity, rec.rarity);
    const finishLock = resolveFinishLock({
      game: rec.game || current.game,
      rarity: resolvedRarity,
      cardName: rec.cardName || current.cardName,
      rawFinish: current.finish,
      imageQuality: current.imageQuality,
      catalogFinishes: rec.allowedFinishes ?? params.catalogFinishes,
    });
    current = {
      ...current,
      game: rec.game || current.game,
      cardName: rec.cardName || current.cardName,
      setCode: rec.setCode || current.setCode,
      setName: rec.setName || current.setName,
      collectorNumber: parsedNum.collector_number,
      cardNumberNumerator: parsedNum.card_number_numerator,
      cardNumberDenominator: parsedNum.card_number_denominator,
      rarity: resolvedRarity,
      year: rec.year ?? current.year,
      language: rec.language ? normalizeLanguage(rec.language) : sanityCheck.sanitizedLanguage,
      finish: finishLock.finish,
      allowedFinishes: finishLock.allowedFinishes,
      autoLocked: finishLock.autoLocked,
      needsFinishReview: finishLock.needsFinishReview,
      marketPrice: rec.marketPrice ?? current.marketPrice,
      catalogVerified: true,
      verificationMethod: 'exact_match',
      officialImageUrl: rec.imageUrl ?? null,
      suggestedMatches: [],
      candidatePrintings: [],
      scanMeta: current.scanMeta
        ? {...current.scanMeta, catalogMatched: true}
        : undefined,
    };
    console.info('[DeckLedger:CatalogMatch]', {
      route: params.route,
      scanItemId: params.scanItemId ?? null,
      method: 'exact_match',
      source: catalogVerification.source,
      game: current.game,
      name: current.cardName,
      setCode: current.setCode,
      collectorNumber: current.collectorNumber,
      numerator: current.cardNumberNumerator,
      finish: current.finish,
    });
    return {
      result: current,
      catalogVerification,
      candidatePrintings: [],
      timings: {
        catalogAndSanityMs: Date.now() - catalogStartMs,
        pass2VisualChoiceMs,
      },
    };
  }

  // Sanity check failed or catalog missed -> retrieve 3-5 official candidates
  const knownSetName =
    sanityCheck.passed && current.game === 'Pokémon'
      ? resolvePokemonSetDisplayName(sanityCheck.sanitizedSetCode)
      : sanityCheck.passed && current.game === 'Yu-Gi-Oh!'
        ? (findYugiohSetByCode(sanityCheck.sanitizedSetCode)?.set_name ?? null)
        : sanityCheck.passed && current.game === 'Flesh and Blood'
          ? (findFabSetByCode(sanityCheck.sanitizedSetCode)?.name ?? null)
          : null;
  current = {
    ...current,
    setCode: sanityCheck.sanitizedSetCode,
    setName: sanityCheck.passed ? (current.setName || knownSetName) : null,
    language: sanityCheck.sanitizedLanguage,
  };

  const candidates = await withSoftTimeout(
    findCandidatePrintingsByName({
      game: current.game,
      cardName: current.cardName,
      collectorNumber: current.collectorNumber,
      setCode: current.setCode,
      setName: current.setName,
      supabase: params.supabase,
      limit: 5,
    }),
    catalogTimeoutMs,
    [],
    'findCandidatePrintingsByName',
  );
  const catalogAndSanityMs = Date.now() - catalogStartMs;

  console.info('[DeckLedger:ScanPipeline] Candidates', {
    route: params.route,
    scanItemId: params.scanItemId ?? null,
    count: candidates.length,
    sanityReason: sanityCheck.reason,
  });

  // Filter & tier candidates via shared multi-game resolver before Pass 2 / Confirm printing
  const {resolved: collectorResolved, filteredCandidates: numberFilteredCandidates} =
    autoResolveUniqueCandidateByCollectorNumber({
      game: current.game,
      candidates,
      collectorNumber: current.collectorNumber,
      setCode: current.setCode,
      setName: current.setName,
      cardName: current.cardName,
      year: current.year,
    });
  const effectiveCandidates = numberFilteredCandidates.map((c) => {
    const resolved = resolveReadableSetInfo({
      game: current.game,
      setCode: c.setCode,
      setName: c.setName,
      collectorNumber: c.collectorNumber,
      year: c.year,
    });
    return resolved.isResolved && resolved.setName !== c.setName
      ? {...c, setName: resolved.setName, setCode: resolved.setCode ?? c.setCode}
      : c;
  });

  // Level 1 visual tie-breaker: only runs on ambiguous / multi-printing candidates
  // after catalog lookup, before auto-resolution or Pass 2.
  const matchedCatalogCandidate: CandidatePrinting | null =
    catalogVerification.matched && catalogVerification.record
      ? {
          catalogId: catalogVerification.record.catalogId ?? null,
          cardName: catalogVerification.record.cardName,
          setCode: catalogVerification.record.setCode,
          setName: catalogVerification.record.setName,
          collectorNumber: catalogVerification.record.collectorNumber,
          rarity: catalogVerification.record.rarity,
          finish: catalogVerification.record.allowedFinishes?.[0] ?? 'normal',
          language: catalogVerification.record.language ?? 'EN',
          year: catalogVerification.record.year,
          imageUrl: catalogVerification.record.imageUrl ?? null,
          allowedFinishes: catalogVerification.record.allowedFinishes,
          validFinishes: catalogVerification.record.validFinishes,
          marketPrice: catalogVerification.record.marketPrice,
          source: catalogVerification.source,
        }
      : null;
  const tieBreakerCandidates: CandidatePrinting[] = [];
  const seenTieBreakerIds = new Set<string>();
  for (const candidate of [
    ...(matchedCatalogCandidate ? [matchedCatalogCandidate] : []),
    ...effectiveCandidates,
  ]) {
    const key = getCandidateReferenceId(candidate);
    if (seenTieBreakerIds.has(key)) continue;
    seenTieBreakerIds.add(key);
    tieBreakerCandidates.push(candidate);
  }

  let tieBreakerOutcome: VisualTieBreakerOutcome | null = null;
  const tieBreakerStartMs = Date.now();
  if (
    params.crops.length > 0 &&
    shouldRunVisualTieBreaker(current, tieBreakerCandidates)
  ) {
    try {
      tieBreakerOutcome = await runVisualTieBreaker({
        pass1: current,
        candidates: tieBreakerCandidates,
        scanCrops: params.crops,
        fetchImpl: params.visualTieBreakerFetch,
        invokeComparison: params.visualTieBreakerInvoker,
        model: params.visualTieBreakerModel,
        route: params.route,
        scanItemId: params.scanItemId,
      });
    } catch (tieBreakErr) {
      console.warn('[DeckLedger:VisualTieBreaker] failed, keeping Pass 1 result', {
        route: params.route,
        scanItemId: params.scanItemId ?? null,
        message: tieBreakErr instanceof Error ? tieBreakErr.message : String(tieBreakErr),
      });
      tieBreakerOutcome = null;
    }
  }
  pass2VisualChoiceMs += Date.now() - tieBreakerStartMs;

  if (tieBreakerOutcome?.used && tieBreakerOutcome.selectedCandidate) {
    const chosen = tieBreakerOutcome.selectedCandidate;
    const parsedNum = parseCollectorNumber(chosen.collectorNumber || current.collectorNumber);
    const resolvedSet = resolveReadableSetInfo({
      game: current.game,
      setCode: chosen.setCode || current.setCode,
      setName: chosen.setName || current.setName,
      collectorNumber: parsedNum.collector_number,
      year: chosen.year ?? current.year,
    });
    const resolvedChosenRarity = sanitizeRarityValue(chosen.rarity, current.rarity);
    const pass1FinishUnknown = current.finish === 'unknown' || current.needsFinishReview;
    const rawFinishForLock =
      pass1FinishUnknown &&
      tieBreakerOutcome.observedFinish &&
      tieBreakerOutcome.observedFinish !== 'unknown'
        ? tieBreakerOutcome.observedFinish
        : current.finish;
    const finishLock = resolveFinishLock({
      game: current.game,
      rarity: resolvedChosenRarity,
      cardName: chosen.cardName || current.cardName,
      rawFinish: rawFinishForLock,
      imageQuality: current.imageQuality,
      catalogFinishes:
        chosen.validFinishes ?? chosen.allowedFinishes ?? params.catalogFinishes,
    });
    current = {
      ...current,
      cardName: chosen.cardName || current.cardName,
      setCode: chosen.setCode || resolvedSet.setCode || current.setCode,
      setName: resolvedSet.setName || chosen.setName || current.setName,
      collectorNumber: parsedNum.collector_number,
      cardNumberNumerator: parsedNum.card_number_numerator,
      cardNumberDenominator: parsedNum.card_number_denominator,
      rarity: resolvedChosenRarity,
      year: chosen.year ?? current.year,
      language: chosen.language ? normalizeLanguage(chosen.language) : current.language,
      finish: finishLock.finish,
      allowedFinishes: finishLock.allowedFinishes,
      ...(chosen.validFinishes?.length ? {validFinishes: chosen.validFinishes} : {}),
      autoLocked: finishLock.autoLocked,
      needsFinishReview: finishLock.needsFinishReview,
      marketPrice: chosen.marketPrice ?? current.marketPrice,
      catalogVerified: true,
      verificationMethod: 'visual_choice',
      officialImageUrl: chosen.imageUrl ?? null,
      suggestedMatches: [],
      candidatePrintings: [],
      visualTieBreakerUsed: true,
      visualTieBreakerReason: 'visual_tiebreaker_match',
      diagnosticReason: '',
      scanMeta: current.scanMeta
        ? {...current.scanMeta, catalogMatched: true}
        : undefined,
    };
    catalogVerification = {
      matched: true,
      source: 'local_catalog',
      record: {
        catalogId: chosen.catalogId ?? null,
        game: current.game,
        setCode: current.setCode ?? '',
        setName: current.setName ?? '',
        collectorNumber: current.collectorNumber ?? '',
        cardName: current.cardName,
        rarity: current.rarity ?? 'Unknown',
        year: current.year,
        language: current.language,
        imageUrl: chosen.imageUrl ?? null,
        marketPrice: chosen.marketPrice,
        allowedFinishes: finishLock.allowedFinishes,
      },
      mismatchReason: null,
      priceStale: false,
    };
    return {
      result: current,
      catalogVerification,
      candidatePrintings: [],
      timings: {catalogAndSanityMs, pass2VisualChoiceMs},
    };
  }

  if (
    tieBreakerOutcome?.used &&
    tieBreakerOutcome.reason !== 'visual_tiebreaker_error'
  ) {
    const reason =
      tieBreakerOutcome.reason === 'language_mismatch'
        ? 'language_mismatch'
        : 'visual_tiebreaker_no_match';
    if (tieBreakerOutcome.reason === 'language_mismatch') {
      catalogVerification = {
        ...catalogVerification,
        matched: false,
        record: null,
        mismatchReason: 'language_mismatch',
      };
    } else {
      catalogVerification = {
        ...catalogVerification,
        matched: false,
        record: null,
      };
    }
    current = {
      ...current,
      catalogVerified: false,
      verificationMethod: 'needs_review',
      diagnosticReason: reason,
      suggestedMatches: effectiveCandidates,
      candidatePrintings: effectiveCandidates,
      visualTieBreakerUsed: true,
      visualTieBreakerReason: reason,
    };
    return {
      result: current,
      catalogVerification,
      candidatePrintings: effectiveCandidates,
      timings: {catalogAndSanityMs, pass2VisualChoiceMs},
    };
  }

  const autoResolvedCandidate =
    collectorResolved ??
    (effectiveCandidates.length === 1 ? effectiveCandidates[0] : null);

  const canAutoResolveUnique =
    sanityCheck.passed &&
    (Boolean(collectorResolved) ||
      current.confidence >= 0.8 ||
      Boolean(
        autoResolvedCandidate &&
          current.setCode &&
          current.setCode.toUpperCase() === autoResolvedCandidate.setCode.toUpperCase(),
      ));

  if (autoResolvedCandidate && canAutoResolveUnique) {
    // Preserve full printed `number/total` (e.g. "158/214") when candidate only has numerator ("158")
    const rawCandCol = (autoResolvedCandidate.collectorNumber ?? '').trim();
    const rawCurCol = (current.collectorNumber ?? '').trim();
    const preferredCollectorStr =
      !rawCandCol.includes('/') && rawCurCol.includes('/')
        ? rawCurCol
        : rawCandCol || rawCurCol;
    const parsedNum = parseCollectorNumber(preferredCollectorStr);
    const prefersCatalogMeta =
      !current.rarity ||
      current.rarity.trim().toLowerCase() === 'unknown' ||
      current.confidence < 0.85;
    const sanitizedCandRarity = prefersCatalogMeta
      ? sanitizeRarityValue(autoResolvedCandidate.rarity, current.rarity)
      : sanitizeRarityValue(current.rarity, autoResolvedCandidate.rarity);
    const resolvedSet = resolveReadableSetInfo({
      game: current.game,
      setCode: autoResolvedCandidate.setCode || current.setCode,
      setName: autoResolvedCandidate.setName || current.setName,
      collectorNumber: parsedNum.collector_number,
      year: autoResolvedCandidate.year ?? current.year,
    });
    const finishLock = resolveFinishLock({
      game: current.game,
      rarity: sanitizedCandRarity,
      cardName: autoResolvedCandidate.cardName || current.cardName,
      rawFinish: current.finish,
      imageQuality: current.imageQuality,
      catalogFinishes:
        autoResolvedCandidate.validFinishes ??
        autoResolvedCandidate.allowedFinishes ??
        params.catalogFinishes,
    });
    current = {
      ...current,
      cardName: autoResolvedCandidate.cardName || current.cardName,
      setCode: autoResolvedCandidate.setCode || resolvedSet.setCode || current.setCode,
      setName: resolvedSet.setName || autoResolvedCandidate.setName || current.setName,
      collectorNumber: parsedNum.collector_number,
      cardNumberNumerator: parsedNum.card_number_numerator,
      cardNumberDenominator: parsedNum.card_number_denominator,
      rarity: sanitizedCandRarity,
      year: autoResolvedCandidate.year ?? current.year,
      language: autoResolvedCandidate.language
        ? normalizeLanguage(autoResolvedCandidate.language)
        : current.language,
      finish: finishLock.finish,
      allowedFinishes: finishLock.allowedFinishes,
      ...(autoResolvedCandidate.validFinishes?.length
        ? {validFinishes: autoResolvedCandidate.validFinishes}
        : {}),
      autoLocked: finishLock.autoLocked,
      needsFinishReview: finishLock.needsFinishReview,
      marketPrice: autoResolvedCandidate.marketPrice ?? current.marketPrice,
      catalogVerified: true,
      verificationMethod: 'exact_match',
      officialImageUrl: autoResolvedCandidate.imageUrl ?? null,
      suggestedMatches: [],
      candidatePrintings: [],
      scanMeta: current.scanMeta
        ? {...current.scanMeta, catalogMatched: true}
        : undefined,
    };
    const resolvedVerification: CatalogVerificationResult = {
      matched: true,
      source: 'local_catalog',
      record: {
        catalogId: autoResolvedCandidate.catalogId ?? null,
        game: current.game,
        setCode: current.setCode ?? '',
        setName: current.setName ?? '',
        collectorNumber: current.collectorNumber ?? '',
        cardName: current.cardName,
        rarity: current.rarity ?? 'Unknown',
        year: current.year,
        language: current.language,
        imageUrl: autoResolvedCandidate.imageUrl ?? null,
        marketPrice: autoResolvedCandidate.marketPrice,
        allowedFinishes: finishLock.allowedFinishes,
      },
      mismatchReason: null,
      priceStale: false,
    };
    return {
      result: current,
      catalogVerification: resolvedVerification,
      candidatePrintings: [],
      timings: {catalogAndSanityMs, pass2VisualChoiceMs},
    };
  }

  // Short-circuit Pass 2 for Yu-Gi-Oh! when setCode + cardName + rarity yields a single high-confidence match
  if (
    current.game === 'Yu-Gi-Oh!' &&
    sanityCheck.passed &&
    current.confidence >= 0.85 &&
    current.setCode &&
    current.cardName &&
    current.rarity &&
    current.rarity.toLowerCase() !== 'unknown'
  ) {
    const ygoSet = findYugiohSetByCode(current.setCode);
    const ygoCardInfo = await withSoftTimeout(
      fetchYgoprodeckSetCardInfo(current.setCode),
      2_500,
      null,
      'fetchYgoprodeckSetCardInfo',
    );
    const nameMatches =
      ygoCardInfo &&
      ygoCardInfo.name.trim().toLowerCase() === current.cardName.trim().toLowerCase();
    if (ygoCardInfo && nameMatches) {
      const sanitizedYgoRarity = sanitizeRarityValue(ygoCardInfo.set_rarity) ?? current.rarity;
      const finishLock = resolveFinishLock({
        game: current.game,
        rarity: sanitizedYgoRarity,
        cardName: ygoCardInfo.name || current.cardName,
        rawFinish: current.finish,
        imageQuality: current.imageQuality,
        catalogFinishes: params.catalogFinishes,
      });
      const parsedNum = parseCollectorNumber(current.collectorNumber || current.setCode);
      current = {
        ...current,
        cardName: ygoCardInfo.name || current.cardName,
        setCode: ygoCardInfo.set_code || current.setCode,
        setName: ygoCardInfo.set_name || ygoSet?.set_name || current.setName,
        collectorNumber: parsedNum.collector_number,
        cardNumberNumerator: parsedNum.card_number_numerator,
        cardNumberDenominator: parsedNum.card_number_denominator,
        rarity: sanitizedYgoRarity,
        finish: finishLock.finish,
        allowedFinishes: finishLock.allowedFinishes,
        autoLocked: finishLock.autoLocked,
        needsFinishReview: finishLock.needsFinishReview,
        catalogVerified: true,
        verificationMethod: 'exact_match',
        suggestedMatches: [],
        candidatePrintings: [],
        scanMeta: current.scanMeta
          ? {...current.scanMeta, catalogMatched: true}
          : undefined,
      };
      return {
        result: current,
        catalogVerification: {
          ...catalogVerification,
          matched: true,
          mismatchReason: null,
        },
        candidatePrintings: [],
        timings: {catalogAndSanityMs, pass2VisualChoiceMs},
      };
    }
  }

  // Short-circuit Pass 2 for One Piece on exact high-confidence cardCode + variant match
  if (
    shouldShortCircuitOnePiecePass2({
      game: current.game,
      cardCode: current.collectorNumber || current.setCode,
      variant: current.finish,
      rarity: current.rarity,
      confidence: current.confidence,
      catalogMatched: catalogVerification.matched,
      sanityPassed: sanityCheck.passed,
    })
  ) {
    const opSet = findOnePieceSetByCode(current.collectorNumber || current.setCode);
    current = {
      ...current,
      setCode: opSet?.set_prefix || current.setCode,
      setName: current.setName || opSet?.set_name || null,
      catalogVerified: true,
      verificationMethod: 'exact_match',
      suggestedMatches: [],
      candidatePrintings: [],
      scanMeta: current.scanMeta
        ? {...current.scanMeta, catalogMatched: true}
        : undefined,
    };
    return {
      result: current,
      catalogVerification: {
        ...catalogVerification,
        matched: true,
        mismatchReason: null,
      },
      candidatePrintings: [],
      timings: {catalogAndSanityMs, pass2VisualChoiceMs},
    };
  }

  // Short-circuit Pass 2 for Flesh and Blood on exact high-confidence setCode + number + pitch + finish match
  if (current.game === 'Flesh and Blood' && sanityCheck.passed) {
    const pitchSource = `${current.cardName} ${current.identifiersRead?.rarityIndicatorDescription ?? ''} ${current.identifiersRead?.setSymbolDescription ?? ''} ${current.identifiersRead?.foilCueDescription ?? ''}`;
    const pitchMatch = pitchSource.match(/\b(red|yellow|blue|pitch\s*[123])\b/i);
    const detectedPitch = pitchMatch ? pitchMatch[1] : null;
    if (
      shouldBypassFabPass2({
        game: current.game,
        confidence: current.confidence,
        setCode: current.setCode,
        collectorNumber: current.collectorNumber,
        pitch: detectedPitch,
        finish: current.finish,
        needsFinishReview: current.needsFinishReview,
      })
    ) {
      const fabSet = findFabSetByCode(current.setCode || current.collectorNumber);
      current = {
        ...current,
        setCode: fabSet?.set_code || current.setCode,
        setName: current.setName || fabSet?.name || null,
        catalogVerified: true,
        verificationMethod: 'exact_match',
        suggestedMatches: [],
        candidatePrintings: [],
        scanMeta: current.scanMeta
          ? {...current.scanMeta, catalogMatched: true}
          : undefined,
      };
      return {
        result: current,
        catalogVerification: {
          ...catalogVerification,
          matched: true,
          mismatchReason: null,
        },
        candidatePrintings: [],
        timings: {catalogAndSanityMs, pass2VisualChoiceMs},
      };
    }
  }

  const canRunVisualChoice =
    effectiveCandidates.length >= 1 &&
    params.crops.length > 0 &&
    (Boolean(params.visualChoiceInvoker) || Boolean(process.env.GEMINI_API_KEY?.trim()));

  if (canRunVisualChoice && (!sanityCheck.passed || !catalogVerification.matched || current.confidence < 0.8)) {
    const pass2StartMs = Date.now();
    try {
      const correctionHints = await withSoftTimeout(
        fetchRecentCorrectionHints({
          game: current.game,
          supabase: params.supabase,
          limit: 3,
        }),
        2_500,
        '',
        'fetchRecentCorrectionHints',
      );
      const visualChoiceOutcome = await withSoftTimeout<
        | {timedOut: true}
        | ({timedOut?: false} & Awaited<ReturnType<typeof runSideBySideVisualChoicePass2>>)
      >(
        runSideBySideVisualChoicePass2({
          scanCrops: params.crops,
          candidates: effectiveCandidates,
          game: current.game,
          cardName: current.cardName,
          sanityCheckReason: sanityCheck.reason,
          pass1Confidence: current.confidence,
          pass1Rarity: current.rarity,
          pass1Finish: current.finish,
          pass1CardNumber: current.collectorNumber,
          needsFinishReview: current.needsFinishReview,
          setIdentifierZone: current.identifiersRead?.setCodeLocation ?? null,
          rawSetCode: current.setCode,
          rawSetTotal: current.cardNumberDenominator,
          setSymbolDescription: current.identifiersRead?.setSymbolDescription ?? null,
          year: current.year,
          correctionHints,
          invoker: params.visualChoiceInvoker,
          pass2TimeoutMs,
          imageDownloadTimeoutMs: Math.min(PASS2_IMAGE_DOWNLOAD_TIMEOUT_MS, pass2TimeoutMs),
        }),
        pass2TimeoutMs,
        {timedOut: true},
        'runSideBySideVisualChoicePass2',
      );
      pass2VisualChoiceMs = Date.now() - pass2StartMs;

      if (
        ('timedOut' in visualChoiceOutcome && visualChoiceOutcome.timedOut) ||
        ('skippedPass2' in visualChoiceOutcome && visualChoiceOutcome.skippedPass2)
      ) {
        current = {
          ...current,
          catalogVerified: false,
          verificationMethod: 'needs_review',
          diagnosticReason: 'Needs Review — Slow response',
          suggestedMatches: effectiveCandidates,
          candidatePrintings: effectiveCandidates,
        };
        return {
          result: current,
          catalogVerification,
          candidatePrintings: effectiveCandidates,
          timings: {catalogAndSanityMs, pass2VisualChoiceMs},
        };
      }

      const visualChoice = visualChoiceOutcome as Awaited<
        ReturnType<typeof runSideBySideVisualChoicePass2>
      >;

      console.info('[DeckLedger:VisualChoicePass2]', {
        route: params.route,
        scanItemId: params.scanItemId ?? null,
        selectedCandidateId:
          visualChoice.selectedCandidate?.catalogId ??
          (visualChoice.selectedCandidate
            ? `${visualChoice.selectedCandidate.setCode}-${visualChoice.selectedCandidate.collectorNumber}`
            : 'none'),
        confidence: visualChoice.confidence,
        reason: visualChoice.reason,
        pass2VisualChoiceMs,
      });

      if (visualChoice.selectedCandidate) {
        const chosen = visualChoice.selectedCandidate;
        const parsedNum = parseCollectorNumber(chosen.collectorNumber || current.collectorNumber);
        const resolvedSet = resolveReadableSetInfo({
          game: current.game,
          setCode: chosen.setCode || current.setCode,
          setName: chosen.setName || current.setName,
          collectorNumber: parsedNum.collector_number,
          year: chosen.year ?? current.year,
        });
        const resolvedChosenRarity = sanitizeRarityValue(chosen.rarity, current.rarity);
        const finishLock = resolveFinishLock({
          game: current.game,
          rarity: resolvedChosenRarity,
          cardName: chosen.cardName || current.cardName,
          rawFinish: current.finish,
          imageQuality: current.imageQuality,
          catalogFinishes:
            chosen.validFinishes ?? chosen.allowedFinishes ?? params.catalogFinishes,
        });
        current = {
          ...current,
          cardName: chosen.cardName || current.cardName,
          setCode: chosen.setCode || resolvedSet.setCode || current.setCode,
          setName: resolvedSet.setName || chosen.setName || current.setName,
          collectorNumber: parsedNum.collector_number,
          cardNumberNumerator: parsedNum.card_number_numerator,
          cardNumberDenominator: parsedNum.card_number_denominator,
          rarity: resolvedChosenRarity,
          year: chosen.year ?? current.year,
          language: chosen.language ? normalizeLanguage(chosen.language) : current.language,
          finish: finishLock.finish,
          allowedFinishes: finishLock.allowedFinishes,
          ...(chosen.validFinishes?.length ? {validFinishes: chosen.validFinishes} : {}),
          autoLocked: finishLock.autoLocked,
          needsFinishReview: finishLock.needsFinishReview,
          marketPrice: chosen.marketPrice ?? current.marketPrice,
          catalogVerified: true,
          verificationMethod: 'visual_choice',
          officialImageUrl: chosen.imageUrl ?? null,
          suggestedMatches: [],
          candidatePrintings: [],
          scanMeta: current.scanMeta
            ? {...current.scanMeta, modelUsed: 'pass1+pass2', catalogMatched: true}
            : undefined,
        };
        catalogVerification = {
          matched: true,
          source: 'live_catalog',
          record: {
            catalogId: chosen.catalogId ?? null,
            game: current.game,
            setCode: current.setCode ?? '',
            setName: current.setName ?? '',
            collectorNumber: current.collectorNumber ?? '',
            cardName: current.cardName,
            rarity: current.rarity ?? 'Unknown',
            year: current.year,
            language: current.language,
            imageUrl: chosen.imageUrl ?? null,
            marketPrice: chosen.marketPrice,
            allowedFinishes: finishLock.allowedFinishes,
          },
          mismatchReason: null,
          priceStale: false,
        };
        return {
          result: current,
          catalogVerification,
          candidatePrintings: [],
          timings: {catalogAndSanityMs, pass2VisualChoiceMs},
        };
      }
    } catch (err) {
      pass2VisualChoiceMs = Date.now() - pass2StartMs;
      console.warn('[DeckLedger:VisualChoicePass2] skipped due to error', {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const fallbackSet = resolveSetFromRawExtraction({
    game: current.game,
    rawSetCode: current.setCode,
    rawCollectorNumber: current.collectorNumber,
    rawSetTotal: current.cardNumberDenominator,
    rawCopyrightYear: current.year ? String(current.year) : current.identifiersRead?.copyrightLine,
    rawSetSymbolDescription: current.identifiersRead?.setSymbolDescription,
    setCode: current.setCode,
    setName: current.setName,
    collectorNumber: current.collectorNumber,
    year: current.year,
  });
  const finalFallbackSetName = fallbackSet.isResolved ? fallbackSet.setName : current.setName;
  const diag = buildConfirmPrintingDiagnostic({
    setName: finalFallbackSetName,
    setCode: fallbackSet.setCode ?? current.setCode,
    collectorNumber: current.collectorNumber,
    candidateCount: effectiveCandidates.length,
    verificationMethod: 'needs_review',
    needsFinishReview: current.needsFinishReview,
    finish: current.finish,
    existingDiagnosticReason:
      current.imageQuality === 'glare'
        ? 'symbol_glare'
        : current.imageQuality === 'blur' || !current.collectorNumber
          ? 'code_unreadable'
          : current.diagnosticReason,
    confidence: current.confidence,
  });
  current = {
    ...current,
    setCode: fallbackSet.setCode ?? current.setCode,
    setName: finalFallbackSetName,
    confidence: diag.safeConfidence,
    diagnosticReason: diag.diagnosticReason || current.diagnosticReason,
    catalogVerified: false,
    verificationMethod: 'needs_review',
    suggestedMatches: effectiveCandidates,
    candidatePrintings: effectiveCandidates,
  };
  return {
    result: current,
    catalogVerification,
    candidatePrintings: effectiveCandidates,
    timings: {catalogAndSanityMs, pass2VisualChoiceMs},
  };
}

const NO_NUMBER_VINTAGE_MTG_SETS = new Set([
  'LEA', 'LEB', '2ED', '3ED', '4ED', '5ED',
  'ARN', 'ATQ', 'LEG', 'DRK', 'FEM', 'ICE',
  'HML', 'ALL', 'MIR', 'VIS', 'WTH', 'TMP', 'STH',
]);

export function isNoNumberVintageFrame(params: {
  game: string;
  year: number | null;
  setCode: string | null;
}): boolean {
  const game = (params.game ?? '').toLowerCase();
  const code = (params.setCode ?? '').trim().toUpperCase();
  if (game.includes('magic')) {
    if (NO_NUMBER_VINTAGE_MTG_SETS.has(code)) return true;
    if (params.year !== null && params.year <= 1998 && code.length > 0) return true;
  }
  return false;
}

export function evaluatePass2Escalation(params: {
  rawPass1: RawGeminiCardJson;
  processedPass1: GeminiCardScanResult;
  catalogResult: CatalogVerificationResult;
}): {shouldEscalate: boolean; reason: ScanEscalationReason | null} {
  const {rawPass1, processedPass1, catalogResult} = params;
  const isSportsFrontOnly = isSportsFrontOnlyGame(processedPass1.game);
  const isVintageNoNumber = isNoNumberVintageFrame({
    game: processedPass1.game,
    year: processedPass1.year,
    setCode: processedPass1.setCode,
  });

  // 1. Truly unknown game or potential crossover frame (e.g. Universes Beyond)
  const rawGameTrimmed = (rawPass1.game ?? '').trim();
  const isUnknownGame = !rawGameTrimmed || rawGameTrimmed.toLowerCase() === 'unknown';
  const possibleCrossover = isPossibleCrossoverCard({
    rawGame: rawPass1.game,
    cardName: rawPass1.cardName,
    setName: rawPass1.setName,
    copyrightLine: rawPass1.identifiersRead?.copyrightLine,
  });
  if (isUnknownGame || possibleCrossover) {
    return {shouldEscalate: true, reason: 'crossover_or_unknown_game'};
  }

  // 2. Code-strip-solvable catalog ambiguities
  if (catalogResult.mismatchReason === 'set_number_name_mismatch') {
    return {shouldEscalate: true, reason: 'set_number_name_mismatch'};
  }
  if (catalogResult.mismatchReason === 'ambiguous_reprint') {
    return {shouldEscalate: true, reason: 'ambiguous_reprint'};
  }
  if (
    !isSportsFrontOnly &&
    (!processedPass1.setCode?.trim() ||
      (!isVintageNoNumber && !processedPass1.collectorNumber?.trim()))
  ) {
    return {shouldEscalate: true, reason: 'missing_set_or_number'};
  }

  // 3. Catalog cross-verification failed to match (setCode, collectorNumber) or returned set/rarity mismatch
  //    (skip for sports front-only scans where no front card number is printed)
  if (!catalogResult.matched && !isSportsFrontOnly) {
    return {shouldEscalate: true, reason: 'catalog_mismatch'};
  }

  // 4. Gate low_confidence behind catalog verification:
  //    if catalog matched (exact name + setCode + collectorNumber), skip Pass 2 even if confidence < 0.80.
  if (!catalogResult.matched && processedPass1.confidence < 0.8) {
    return {shouldEscalate: true, reason: 'low_confidence'};
  }

  // Note: finish_ambiguous, language_uncertain, and poor_image_quality do NOT trigger Pass 2;
  // they route straight to needs_review with diagnosticReason preserved.
  return {shouldEscalate: false, reason: null};
}

let cachedAiClient: GoogleGenAI | null = null;

function getServerGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiScannerError(
      'GEMINI_API_KEY is not configured on the server. Add your Gemini API key in Settings > Secrets.',
      503,
    );
  }
  if (!cachedAiClient) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {headers: {'User-Agent': 'aistudio-build'}},
    });
  }
  return cachedAiClient;
}

function buildInputBlocks(
  userPrompt: string,
  crops: ValidatedCropInput[],
): Array<{type: 'text'; text: string} | {type: 'image'; mime_type: string; data: string}> {
  const isComposite = crops.length === 1 && crops[0].region === 'composite';
  if (isComposite) {
    return [
      {type: 'text', text: userPrompt},
      {
        type: 'image',
        mime_type: crops[0].mimeType,
        data: crops[0].base64Data,
      },
    ];
  }

  const blocks: Array<
    {type: 'text'; text: string} | {type: 'image'; mime_type: string; data: string}
  > = [{type: 'text', text: userPrompt}];

  for (const crop of crops) {
    blocks.push({type: 'text', text: `[REGION: ${crop.region}]`});
    blocks.push({
      type: 'image',
      mime_type: crop.mimeType,
      data: crop.base64Data,
    });
  }
  return blocks;
}

async function defaultInvokeGeminiPass(
  req: GeminiPassCallRequest,
): Promise<GeminiPassCallResponse> {
  const ai = getServerGeminiClient();
  const inputBlocks = buildInputBlocks(req.userPrompt, req.crops);
  const timeoutMs =
    req.timeoutMs ?? (req.pass === 'pass1' ? PASS1_TIMEOUT_MS : PASS2_TIMEOUT_MS);

  const generationConfig: Record<string, unknown> = {
    temperature: req.temperature,
    seed: 42,
  };
  if (req.pass === 'pass1') {
    // Minimize/disable thinking budget on Pass 1 so routine scans avoid reasoning token overhead
    generationConfig.thinking_level = 'minimal';
  }

  const {interaction, parsed} = await withAbortTimeout(
    (signal) =>
      runWithConcurrencyAndBackoff(
        async () => {
          const resp = await ai.interactions.create(
            {
              model: req.model,
              system_instruction: req.systemInstruction,
              input: inputBlocks,
              store: false,
              generation_config: generationConfig as never,
              response_format: {
                type: 'text',
                mime_type: req.responseMimeType,
                schema: req.schema,
              },
            },
            {signal, timeout: timeoutMs},
          );
          const rawText = resp.output_text?.trim();
          if (!rawText) {
            throw new GeminiScannerError('Gemini returned an empty recognition response.', 502);
          }
          const json = parseGeminiJsonSafely<RawGeminiCardJson>(rawText);
          return {interaction: resp, parsed: json};
        },
        {
          maxRetries: 1,
          baseDelayMs: 300,
          signal,
          retryOnError: (err) =>
            err instanceof GeminiScannerError && err.status === 502,
        },
      ),
    timeoutMs,
    `Gemini ${req.pass} timed out after ${Math.round(timeoutMs / 1000)}s.`,
    504,
    req.signal,
  );

  const anyInteraction = interaction as unknown as {
    usage?: GeminiPassCallResponse['usageMetadata'];
    usageMetadata?: GeminiPassCallResponse['usageMetadata'];
  };

  return {
    rawJson: parsed,
    usageMetadata: anyInteraction.usageMetadata ?? anyInteraction.usage,
  };
}

export interface RunCardScanParams {
  crops: ValidatedCropInput[];
  backImage?: ValidatedCropInput;
  backRoiStrip?: ValidatedCropInput;
  isComposite?: boolean;
  includedRegions?: SourceCropRegionKey[];
  catalogFinishes?: string[];
  /** Send only the cropped full card on Pass 1 when available, deferring ROI strips to Pass 2 */
  useSingleCropPass1?: boolean;
  /** Optional resolver returning game-specific enhanced ROI strip(s) on Pass 2 escalation */
  escalationCropsResolver?: (params: {
    game: string;
    roiRegions: RoiRegionSpec[];
    pass1Result: GeminiCardScanResult;
  }) => Promise<ValidatedCropInput[]> | ValidatedCropInput[];
  /** Optional dependency injection hooks for deterministic unit testing */
  invokeGeminiPass?: GeminiPassInvoker;
  catalogLookup?: CatalogLookupFn;
  pass1Model?: string;
  pass2Model?: string;
  /** Skip Pass 2 escalation inside runCardScan when caller runs resolveCatalogAndVisualVerification */
  skipPass2Escalation?: boolean;
  pass1TimeoutMs?: number;
  pass2TimeoutMs?: number;
  catalogTimeoutMs?: number;
  batchHints?: ScanBatchHints;
}

export async function analyzeCardCropsWithGemini(
  params: RunCardScanParams,
): Promise<GeminiCardScanResult> {
  const startMs = Date.now();
  const scanId = crypto.randomUUID();
  const invoke = params.invokeGeminiPass ?? defaultInvokeGeminiPass;
  const pass1Model = params.pass1Model ?? getGeminiPass1Model();
  const pass2Model = params.pass2Model ?? getGeminiPass2Model();

  const isComposite =
    params.isComposite ?? (params.crops.length === 1 && params.crops[0].region === 'composite');

  const isSportsFrontBack = Boolean(params.backImage);
  const fullCrop = params.crops.find((c) => c.region === 'full');
  const pass1Crops = isSportsFrontBack
    ? [
        ...(fullCrop ? [fullCrop] : params.crops),
        params.backImage!,
        ...(params.backRoiStrip ? [params.backRoiStrip] : []),
      ]
    : !isComposite && params.useSingleCropPass1 && fullCrop
      ? [fullCrop]
      : params.crops;

  const pass1RegionSummary = isComposite
    ? (params.includedRegions ?? [
        'full',
        'topLeft',
        'topRight',
        'bottomLeft',
        'bottomRight',
        'midRight',
        'bottomStrip',
      ]).join(', ')
    : pass1Crops.map((c) => c.region).join(', ');

  // --- PASS 1: Fast, lean identifier extraction (or Sports Front + Back paired extraction) ---
  const hintParts: string[] = [];
  if (params.batchHints?.game) hintParts.push(`game=${params.batchHints.game}`);
  if (params.batchHints?.set) hintParts.push(`set=${params.batchHints.set}`);
  if (params.batchHints?.language) hintParts.push(`language=${params.batchHints.language}`);
  const batchHintSuffix =
    hintParts.length > 0
      ? ` Optional batch context hints (verify against printed card text): ${hintParts.join(', ')}.`
      : '';

  const pass1Prompt = (isSportsFrontBack
    ? `Read these paired FRONT and BACK images (${pass1RegionSummary}) of one sports card. Extract player/team/sport/brand/RC/parallel/autograph from FRONT, and literal printed_card_number, printed_copyright_year, exact set/subset, and serial_number from BACK.`
    : isComposite
      ? `Read this single stitched WebP card contact sheet containing labeled regions (${pass1RegionSummary}). Return lean JSON identifiers only.`
      : `Read these ${pass1Crops.length} cropped regions (${pass1RegionSummary}) from one card photo. Return lean JSON identifiers only.`) + batchHintSuffix;

  const invokeWithJsonRetry = async (
    req: GeminiPassCallRequest,
    budgetMs: number,
  ): Promise<GeminiPassCallResponse> => {
    return withAbortTimeout(
      async (signal) => {
        const reqWithSignal: GeminiPassCallRequest = {
          ...req,
          signal,
          timeoutMs: budgetMs,
        };
        try {
          return await invoke(reqWithSignal);
        } catch (err) {
          if (signal.aborted) throw err;
          const isMalformedJson =
            (err instanceof GeminiScannerError && err.status === 502) ||
            err instanceof SyntaxError;
          if (!isMalformedJson) {
            throw err;
          }
          // Exactly one automatic retry on malformed/truncated JSON
          return await invoke(reqWithSignal);
        }
      },
      budgetMs,
      `Card recognition (${req.pass}) timed out after ${Math.round(budgetMs / 1000)}s. Please try again.`,
      504,
    );
  };

  const pass1TimeoutMs = params.pass1TimeoutMs ?? PASS1_TIMEOUT_MS;
  const pass2TimeoutMs = params.pass2TimeoutMs ?? PASS2_TIMEOUT_MS;
  const catalogTimeoutMs = params.catalogTimeoutMs ?? EXTERNAL_FETCH_TIMEOUT_MS;

  const pass1Response = await invokeWithJsonRetry(
    {
      pass: 'pass1',
      model: pass1Model,
      systemInstruction: isSportsFrontBack
        ? SPORTS_FRONT_BACK_INSTRUCTION
        : CARD_SCAN_PASS1_INSTRUCTION,
      userPrompt: pass1Prompt,
      crops: pass1Crops,
      temperature: 0,
      responseMimeType: 'application/json',
      schema: (isSportsFrontBack
        ? SPORTS_FRONT_BACK_JSON_SCHEMA
        : CARD_SCAN_PASS1_JSON_SCHEMA) as unknown as Record<string, unknown>,
      thinkingBudget: 0,
    },
    pass1TimeoutMs,
  );

  const pass1LatencyMs = Math.max(0, Date.now() - startMs);
  const pass1Usage = extractTokenUsage(pass1Response.usageMetadata);
  let totalInputTokens = pass1Usage.inputTokens;
  let totalOutputTokens = pass1Usage.outputTokens + pass1Usage.thoughtsTokens;

  // Normalize Pass 1 game before catalog lookup
  const pass1NormalizedGame = pass1Response.rawJson.game
    ? normalizeGameClassification({
        rawGame: pass1Response.rawJson.game,
        cardName: pass1Response.rawJson.cardName,
        setName: pass1Response.rawJson.setName,
        copyrightLine: pass1Response.rawJson.identifiersRead?.copyrightLine,
      })
    : null;

  // --- CATALOG CROSS-VERIFICATION (Pass 1) ---
  const pass1CatalogFallback: CatalogVerificationResult = {
    matched: false,
    source: 'none',
    record: null,
    mismatchReason: null,
    priceStale: false,
  };
  const pass1Catalog = await withSoftTimeout(
    verifyCardAgainstCatalog(
      {
        game: pass1NormalizedGame,
        setCode: pass1Response.rawJson.setCode,
        collectorNumber: pass1Response.rawJson.collectorNumber,
        cardName: pass1Response.rawJson.cardName,
        setName: pass1Response.rawJson.setName,
        rarity: pass1Response.rawJson.rarity,
        language: normalizeLanguage(pass1Response.rawJson.language),
      },
      {customLookup: params.catalogLookup},
    ),
    catalogTimeoutMs,
    pass1CatalogFallback,
    'verifyCardAgainstCatalog(pass1)',
  );

  // Post-process + foil-detection.ts single-finish auto-lock
  const processedPass1 = postProcessGeminiScanResult(
    pass1Response.rawJson,
    params.catalogFinishes,
    pass1Catalog,
  );

  const pass1MediaResolution = isSportsFrontBack
    ? 'sports_front_back'
    : pass1Crops.length > 1
      ? 'dual_crop_roi'
      : isComposite
        ? 'composite'
        : 'single_crop';
  const pass1Cost = estimateGeminiCostUsd({
    model: pass1Model,
    promptTokens: pass1Usage.inputTokens,
    candidateTokens: pass1Usage.outputTokens,
    thoughtsTokens: pass1Usage.thoughtsTokens,
  });

  const pass1TotalTokens =
    Number(pass1Response.usageMetadata?.totalTokenCount ?? 0) ||
    pass1Usage.inputTokens + pass1Usage.outputTokens + pass1Usage.thoughtsTokens;

  logScanTelemetry({
    pass: 'primary',
    passRole: 'pass_1',
    scanId,
    model: pass1Model,
    pass1Model,
    pass2Model: null,
    promptTokens: pass1Usage.inputTokens,
    candidateTokens: pass1Usage.outputTokens,
    thoughtsTokens: pass1Usage.thoughtsTokens,
    totalTokens: pass1TotalTokens,
    mediaResolution: pass1MediaResolution,
    latencyMs: pass1LatencyMs,
    estimatedCostUsd: pass1Cost,
    catalogMatched: pass1Catalog.matched,
  });

  const escalation = evaluatePass2Escalation({
    rawPass1: pass1Response.rawJson,
    processedPass1,
    catalogResult: pass1Catalog,
  });

  if (params.skipPass2Escalation || !escalation.shouldEscalate) {
    const latencyMs = Math.max(0, Date.now() - startMs);
    const scanMeta: ScanMeta = {
      modelUsed: 'pass1',
      pass1Model,
      pass2Model: null,
      escalationReason: params.skipPass2Escalation ? null : escalation.reason,
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      thoughtsTokens: pass1Usage.thoughtsTokens,
      totalTokens: pass1TotalTokens,
      estimatedCostUsd: pass1Cost,
      mediaResolution: pass1MediaResolution,
      latencyMs,
      catalogMatched: pass1Catalog.matched,
    };
    return {
      ...processedPass1,
      scanMeta,
    };
  }

  // --- PASS 2: Targeted escalation with game-specific ROI strips (runs at most once) ---
  const pass2StartMs = Date.now();
  const roiRegions = getRoiCropRegions(processedPass1.game, 'escalation');
  let pass2Crops = params.crops;
  if (params.escalationCropsResolver) {
    const resolvedRoiCrops = await params.escalationCropsResolver({
      game: processedPass1.game,
      roiRegions,
      pass1Result: processedPass1,
    });
    if (resolvedRoiCrops.length > 0) {
      const hasFullInResolved = resolvedRoiCrops.some((c) => c.region === 'full');
      pass2Crops =
        fullCrop && !hasFullInResolved ? [fullCrop, ...resolvedRoiCrops] : resolvedRoiCrops;
    }
  }

  const pass2RegionSummary = isComposite
    ? pass1RegionSummary
    : pass2Crops.map((c) => c.region).join(', ');
  const roiHint = roiRegions.map((r) => `${r.label} [${r.regionKey}]`).join('; ');

  const gameCheatSheet = buildGameCheatSheetPromptSection(processedPass1.game);

  const pass2Prompt = [
    isComposite
      ? `Re-inspect this stitched WebP card contact sheet (${pass2RegionSummary}) carefully using all per-game visual indicator rules.`
      : `Re-inspect these ${pass2Crops.length} cropped regions (${pass2RegionSummary}) carefully using all per-game visual indicator rules.`,
    `Escalation trigger: ${escalation.reason}.`,
    roiHint ? `Priority ROI zones for ${processedPass1.game}: ${roiHint}.` : '',
    gameCheatSheet,
    `Initial read was: game=${pass1Response.rawJson.game ?? 'null'}, cardName=${pass1Response.rawJson.cardName}, setCode=${pass1Response.rawJson.setCode ?? 'null'}, collectorNumber=${pass1Response.rawJson.collectorNumber ?? 'null'}, rarity=${pass1Response.rawJson.rarity ?? 'null'}, finish=${pass1Response.rawJson.finish}.`,
    'Verify every corner/strip indicator explicitly and return strict JSON. If finish cannot be verified with certainty on a multi-finish card, output "unknown".',
  ]
    .filter(Boolean)
    .join(' ');

  let pass2Response: GeminiPassCallResponse;
  try {
    pass2Response = await invokeWithJsonRetry(
      {
        pass: 'pass2',
        model: pass2Model,
        systemInstruction: CARD_SCAN_SYSTEM_INSTRUCTION,
        userPrompt: pass2Prompt,
        crops: pass2Crops,
        temperature: 0,
        responseMimeType: 'application/json',
        schema: CARD_SCAN_JSON_SCHEMA as unknown as Record<string, unknown>,
        thinkingBudget: null,
      },
      pass2TimeoutMs,
    );
  } catch (pass2Err) {
    console.warn('[DeckLedger:Pass2Escalation] timed out or failed; returning Pass 1 partial result', {
      message: pass2Err instanceof Error ? pass2Err.message : String(pass2Err),
    });
    const latencyMs = Math.max(0, Date.now() - startMs);
    return {
      ...processedPass1,
      catalogVerified: false,
      verificationMethod: 'needs_review',
      diagnosticReason: processedPass1.diagnosticReason || 'Needs Review — Slow response',
      scanMeta: {
        modelUsed: 'pass1',
        pass1Model,
        pass2Model: null,
        escalationReason: escalation.reason,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        latencyMs,
        catalogMatched: pass1Catalog.matched,
      },
    };
  }

  const pass2LatencyMs = Math.max(0, Date.now() - pass2StartMs);
  const pass2Usage = extractTokenUsage(pass2Response.usageMetadata);
  totalInputTokens += pass2Usage.inputTokens;
  totalOutputTokens += pass2Usage.outputTokens + pass2Usage.thoughtsTokens;

  const pass2NormalizedGame = pass2Response.rawJson.game
    ? normalizeGameClassification({
        rawGame: pass2Response.rawJson.game,
        cardName: pass2Response.rawJson.cardName,
        setName: pass2Response.rawJson.setName,
        copyrightLine: pass2Response.rawJson.identifiersRead?.copyrightLine,
        setSymbolDescription: pass2Response.rawJson.identifiersRead?.setSymbolDescription,
      })
    : null;

  // Re-run catalog verification and allowedFinishes check after Pass 2
  const pass2Catalog = await verifyCardAgainstCatalog(
    {
      game: pass2NormalizedGame,
      setCode: pass2Response.rawJson.setCode,
      collectorNumber: pass2Response.rawJson.collectorNumber,
      cardName: pass2Response.rawJson.cardName,
      setName: pass2Response.rawJson.setName,
      rarity: pass2Response.rawJson.rarity,
      language: normalizeLanguage(pass2Response.rawJson.language),
    },
    {customLookup: params.catalogLookup},
  );

  const processedPass2 = postProcessGeminiScanResult(
    pass2Response.rawJson,
    params.catalogFinishes,
    pass2Catalog,
  );

  const pass2Cost = estimateGeminiCostUsd({
    model: pass2Model,
    promptTokens: pass2Usage.inputTokens,
    candidateTokens: pass2Usage.outputTokens,
    thoughtsTokens: pass2Usage.thoughtsTokens,
  });
  const pass2MediaResolution =
    pass2Crops.length > 1 ? 'dual_crop_roi' : isComposite ? 'composite' : 'single_crop';
  const pass2TotalTokens =
    Number(pass2Response.usageMetadata?.totalTokenCount ?? 0) ||
    pass2Usage.inputTokens + pass2Usage.outputTokens + pass2Usage.thoughtsTokens;
  const blendedCostUsd = Number((pass1Cost + pass2Cost).toFixed(6));

  const latencyMs = Math.max(0, Date.now() - startMs);
  const scanMeta: ScanMeta = {
    modelUsed: 'pass1+pass2',
    pass1Model,
    pass2Model,
    escalationReason: escalation.reason,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    thoughtsTokens: pass1Usage.thoughtsTokens + pass2Usage.thoughtsTokens,
    totalTokens: pass1TotalTokens + pass2TotalTokens,
    estimatedCostUsd: blendedCostUsd,
    mediaResolution: pass2MediaResolution,
    latencyMs,
    catalogMatched: pass2Catalog.matched,
  };

  logScanTelemetry({
    pass: 'escalation',
    passRole: 'pass_2_escalation',
    scanId,
    model: pass2Model,
    pass1Model,
    pass2Model,
    promptTokens: pass2Usage.inputTokens,
    candidateTokens: pass2Usage.outputTokens,
    thoughtsTokens: pass2Usage.thoughtsTokens,
    totalTokens: pass2TotalTokens,
    mediaResolution: pass2MediaResolution,
    latencyMs: pass2LatencyMs,
    estimatedCostUsd: pass2Cost,
    catalogMatched: pass2Catalog.matched,
  });

  return {
    ...processedPass2,
    scanMeta,
  };
}

export const runCardScan = analyzeCardCropsWithGemini;

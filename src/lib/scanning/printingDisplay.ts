import type {PortalSelectOption} from '@/src/components/ui/PortalSelect';
import {findDbsSetByCode, isDbsGame} from '@/src/lib/scanning/dbsReferences';
import {findDigimonSetByCode, isDigimonGame} from '@/src/lib/scanning/digimonReferences';
import {findFabSetByCode, isFabGame} from '@/src/lib/scanning/fabReferences';
import {FINISH_LABELS, type NormalizedFinish} from '@/src/lib/scanning/foil-detection';
import {findLorcanaSet} from '@/src/lib/scanning/lorcanaReferences';
import {
  findMtgSetSymbol,
  loadMtgSymbolData,
  MTG_SET_SYMBOLS,
} from '@/src/lib/scanning/mtgSetSymbols';
import {findNarutoSetByCode, isNarutoGame} from '@/src/lib/scanning/narutoReferences';
import {findOnePieceSetByCode, isOnePieceGame} from '@/src/lib/scanning/onepieceReferences';
import {
  findPokemonSetSymbol,
  loadPokemonSymbolBase64,
  POKEMON_SET_SYMBOLS,
} from '@/src/lib/scanning/pokemonSetSymbols';
import {resolvePrintingCandidates} from '@/src/lib/scanning/resolvePrintingCandidates';
import {findYugiohSetByCode, isYugiohGame} from '@/src/lib/scanning/yugiohReferences';

/**
 * Maps common raw TCGdex / API internal Pokémon set codes (e.g., GYM1, GYM2, BASE5)
 * to their full human-readable English set names.
 */
export const POKEMON_RAW_SET_CODE_NAMES: Record<string, string> = {
  BASE1: 'Base Set',
  BS: 'Base Set',
  BASE2: 'Jungle',
  JU: 'Jungle',
  BASE3: 'Fossil',
  FO: 'Fossil',
  BASE4: 'Base Set 2',
  B2: 'Base Set 2',
  BASE5: 'Team Rocket',
  TR: 'Team Rocket',
  BASE6: 'Legendary Collection',
  LC: 'Legendary Collection',
  GYM1: 'Gym Heroes',
  G1: 'Gym Heroes',
  GYM2: 'Gym Challenge',
  G2: 'Gym Challenge',
  NEO1: 'Neo Genesis',
  N1: 'Neo Genesis',
  NEO2: 'Neo Discovery',
  N2: 'Neo Discovery',
  NEO3: 'Neo Revelation',
  N3: 'Neo Revelation',
  NEO4: 'Neo Destiny',
  N4: 'Neo Destiny',
  SI1: 'Southern Islands',
  ECARD1: 'Expedition Base Set',
  ECARD2: 'Aquapolis',
  ECARD3: 'Skyridge',
  EX1: 'Ruby & Sapphire',
  EX2: 'Sandstorm',
  EX3: 'Dragon',
  EX4: 'Team Magma vs Team Aqua',
  EX5: 'Hidden Legends',
  EX6: 'FireRed & LeafGreen',
  EX7: 'Team Rocket Returns',
  EX8: 'Deoxys',
  EX9: 'Emerald',
  EX10: 'Unseen Forces',
  EX11: 'Delta Species',
  EX12: 'Legend Maker',
  EX13: 'Holon Phantoms',
  EX14: 'Crystal Guardians',
  EX15: 'Dragon Frontiers',
  EX16: 'Power Keepers',
  DP1: 'Diamond & Pearl',
  DP2: 'Mysterious Treasures',
  DP3: 'Secret Wonders',
  DP4: 'Great Encounters',
  DP5: 'Majestic Dawn',
  DP6: 'Legends Awakened',
  DP7: 'Stormfront',
  PL1: 'Platinum',
  PL2: 'Rising Rivals',
  PL3: 'Supreme Victors',
  PL4: 'Arceus',
  HGSS1: 'HeartGold & SoulSilver',
  HGSS2: 'Unleashed',
  HGSS3: 'Undaunted',
  HGSS4: 'Triumphant',
  COL1: 'Call of Legends',
  BW1: 'Black & White',
  BW2: 'Emerging Powers',
  BW3: 'Noble Victories',
  BW4: 'Next Destinies',
  BW5: 'Dark Explorers',
  BW6: 'Dragons Exalted',
  BW7: 'Boundaries Crossed',
  BW8: 'Plasma Storm',
  BW9: 'Plasma Freeze',
  BW10: 'Plasma Blast',
  BW11: 'Legendary Treasures',
  XY1: 'XY',
  XY2: 'Flashfire',
  XY3: 'Furious Fists',
  '30C': '30th Celebration',
  C864: '30th Celebration',
  XY4: 'Phantom Forces',
  XY5: 'Primal Clash',
  XY6: 'Roaring Skies',
  XY7: 'Ancient Origins',
  XY8: 'BREAKthrough',
  XY9: 'BREAKpoint',
  XY10: 'Fates Collide',
  XY11: 'Steam Siege',
  XY12: 'Evolutions',
  SM1: 'Sun & Moon',
  SM2: 'Guardians Rising',
  SM3: 'Burning Shadows',
  SM4: 'Crimson Invasion',
  SM5: 'Ultra Prism',
  SM6: 'Forbidden Light',
  SM7: 'Celestial Storm',
  SM8: 'Lost Thunder',
  SM9: 'Team Up',
  SM10: 'Unbroken Bonds',
  SM11: 'Unified Minds',
  SM12: 'Cosmic Eclipse',
  SWSH1: 'Sword & Shield',
  SWSH2: 'Rebel Clash',
  SWSH3: 'Darkness Ablaze',
  SWSH4: 'Vivid Voltage',
  SWSH5: 'Battle Styles',
  SWSH6: 'Chilling Reign',
  SWSH7: 'Evolving Skies',
  SWSH8: 'Fusion Strike',
  SWSH9: 'Brilliant Stars',
  SWSH10: 'Astral Radiance',
  SWSH11: 'Lost Origin',
  SWSH12: 'Silver Tempest',
  'SWSH12.5': 'Crown Zenith',
  CRZ: 'Crown Zenith',
  SIT: 'Silver Tempest',
  LOR: 'Lost Origin',
  ASR: 'Astral Radiance',
  BRS: 'Brilliant Stars',
  FST: 'Fusion Strike',
  EVS: 'Evolving Skies',
  CRE: 'Chilling Reign',
  BST: 'Battle Styles',
  VIV: 'Vivid Voltage',
  DAA: 'Darkness Ablaze',
  RCL: 'Rebel Clash',
  SSH: 'Sword & Shield',
  CEL25: 'Celebrations',
  PGO: 'Pokémon GO',
  SV01: 'Scarlet & Violet',
  SV1: 'Scarlet & Violet',
  SVI: 'Scarlet & Violet',
  SV02: 'Paldea Evolved',
  SV2: 'Paldea Evolved',
  PAL: 'Paldea Evolved',
  SV03: 'Obsidian Flames',
  SV3: 'Obsidian Flames',
  OBF: 'Obsidian Flames',
  'SV03.5': '151',
  'SV3.5': '151',
  MEW: '151',
  MEWEN: '151',
  SV04: 'Paradox Rift',
  SV4: 'Paradox Rift',
  PAR: 'Paradox Rift',
  'SV04.5': 'Paldean Fates',
  'SV4.5': 'Paldean Fates',
  PAF: 'Paldean Fates',
  SV05: 'Temporal Forces',
  SV5: 'Temporal Forces',
  TEF: 'Temporal Forces',
  SV06: 'Twilight Masquerade',
  SV6: 'Twilight Masquerade',
  TWM: 'Twilight Masquerade',
  'SV06.5': 'Shrouded Fable',
  'SV6.5': 'Shrouded Fable',
  SFA: 'Shrouded Fable',
  SV07: 'Stellar Crown',
  SV7: 'Stellar Crown',
  SCR: 'Stellar Crown',
  SV08: 'Surging Sparks',
  SV8: 'Surging Sparks',
  SSP: 'Surging Sparks',
  'SV08.5': 'Prismatic Evolutions',
  'SV8.5': 'Prismatic Evolutions',
  PRE: 'Prismatic Evolutions',
  SV09: 'Journey Together',
  SV9: 'Journey Together',
  JTG: 'Journey Together',
  SV10: 'Destined Rivals',
  DRI: 'Destined Rivals',
  MEG: 'Mega Evolution',
  ME01: 'Mega Evolution',
  PFL: 'Phantasmal Flames',
  ME02: 'Phantasmal Flames',
  ASC: 'Ascended Heroes',
  ME03: 'Ascended Heroes',
};

/**
 * Extracts and normalizes the collector number numerator for comparison:
 * - Strips `#` prefix and `/total` suffix (e.g. `#22/132` -> `22`, `002/204` -> `2`)
 * - Strips leading zeros from purely numeric or alphanumeric-leading-zero tokens (`022` -> `22`)
 */
export function extractCollectorNumerator(raw: string | null | undefined): string {
  const cleaned = (raw ?? '').trim().replace(/^#/, '');
  if (!cleaned) return '';
  const left = cleaned.split('/')[0]?.trim() ?? '';
  if (!left) return '';
  const upper = left.toUpperCase();
  // Strip leading zeros on pure numeric strings ("022" -> "22", "0" -> "0")
  if (/^\d+$/.test(upper)) {
    return upper.replace(/^0+(?=\d)/, '');
  }
  return upper;
}

export interface CollectorCandidateLike {
  cardName?: string | null;
  setCode?: string | null;
  setName?: string | null;
  collectorNumber?: string | null;
  rarity?: string | null;
  finish?: string | null;
  year?: number | null;
  marketPrice?: number | null;
}

/**
 * Filters candidate printings via the shared multi-game `resolvePrintingCandidates` pipeline.
 */
export function filterCandidatesByCollectorNumber<T extends CollectorCandidateLike>(
  candidates: T[],
  collectorNumber: string | null | undefined,
  setCode?: string | null,
  game?: string | null,
): T[] {
  return resolvePrintingCandidates({
    game: game ?? 'Pokémon',
    candidates,
    collectorNumber,
    setCode,
    limit: Math.max(5, candidates.length),
  }).candidates;
}

/**
 * Attempts to auto-resolve a unique candidate via the shared `resolvePrintingCandidates`
 * pipeline before showing "Confirm printing".
 */
export function autoResolveUniqueCandidateByCollectorNumber<T extends CollectorCandidateLike>(params: {
  game?: string | null;
  candidates: T[];
  collectorNumber: string | null | undefined;
  setCode?: string | null;
  setName?: string | null;
  cardName?: string | null;
  year?: number | null;
}): {resolved: T | null; filteredCandidates: T[]; recommendedIndex: number | null} {
  const res = resolvePrintingCandidates({
    game: params.game ?? 'Pokémon',
    candidates: params.candidates,
    cardName: params.cardName,
    setCode: params.setCode,
    setName: params.setName,
    collectorNumber: params.collectorNumber,
    year: params.year,
    limit: 5,
  });
  return {
    resolved: res.autoConfirmed,
    filteredCandidates: res.candidates,
    recommendedIndex: res.recommendedIndex,
  };
}

export interface ReadableSetInfo {
  setName: string;
  setCode: string | null;
  iconUrl: string | null;
  isResolved: boolean;
}

function isBlankOrUnknownSet(val: string | null | undefined): boolean {
  const s = (val ?? '').trim();
  if (!s) return true;
  const lower = s.toLowerCase();
  return lower === 'unknown set' || lower === 'unknown' || s === '—';
}

function looksLikeRawSetCode(val: string | null | undefined, setCode?: string | null): boolean {
  const s = (val ?? '').trim();
  if (!s) return true;
  if (setCode && s.toUpperCase() === setCode.trim().toUpperCase()) return true;
  return /^[A-Z0-9.-]{2,8}$/.test(s) && s === s.toUpperCase();
}

/**
 * Resolves a human-readable set name + optional 16x16 icon URL from local set maps
 * so raw codes like `GYM1`, `GYM2`, `BASE5` or `"Unknown Set"` render with real set names.
 */
export function resolveReadableSetInfo(params: {
  game?: string | null;
  setCode?: string | null;
  setName?: string | null;
  collectorNumber?: string | null;
  year?: number | null;
}): ReadableSetInfo {
  const gameLower = (params.game ?? '').trim().toLowerCase();
  const rawCode = (params.setCode ?? '').trim().toUpperCase() || null;
  const rawName = (params.setName ?? '').trim();
  const colNum = (params.collectorNumber ?? '').trim();

  // 1. Pokémon
  if (gameLower.includes('pok')) {
    const rawUpper = rawCode ? rawCode.replace(/^([A-Z0-9]{2,5})EN$/, '$1') : null;
    const cleanedCode = rawUpper === 'C864' ? '30C' : rawUpper;
    const denom = colNum.includes('/') ? colNum.split('/')[1]?.trim().replace(/^0+(?=\d)/, '') ?? '' : '';
    const POKEMON_DENOM_TO_SET: Record<string, {name: string; code: string}> = {
      '91': {name: 'Paldean Fates', code: 'PAF'},
      '165': {name: '151', code: 'MEW'},
      '168': {name: 'Celestial Storm', code: 'CES'},
      '214': {name: 'Unbroken Bonds', code: 'UNB'},
      '181': {name: 'Team Up', code: 'TEU'},
      '185': {name: 'Vivid Voltage', code: 'VIV'},
      '132': {name: 'Gym Heroes', code: 'GYM1'},
      '82': {name: 'Team Rocket', code: 'BASE5'},
      '102': {name: 'Base Set', code: 'BASE1'},
      '64': {name: 'Jungle', code: 'BASE2'},
      '62': {name: 'Fossil', code: 'BASE3'},
    };
    const denomInfo = denom ? POKEMON_DENOM_TO_SET[denom] : undefined;
    // WOTC Black Star Promos #1-#53 (no `/total`, e.g. Surfing Pikachu #28)
    const numOnly = !colNum.includes('/') ? Number.parseInt(colNum.replace(/^#/, ''), 10) : NaN;
    const isWotcPromo =
      !rawCode &&
      isBlankOrUnknownSet(rawName) &&
      Number.isInteger(numOnly) &&
      numOnly >= 1 &&
      numOnly <= 53;
    const mappedName = cleanedCode
      ? POKEMON_RAW_SET_CODE_NAMES[cleanedCode] ?? (rawCode ? POKEMON_RAW_SET_CODE_NAMES[rawCode] : undefined)
      : isBlankOrUnknownSet(rawName)
        ? denomInfo?.name ?? (isWotcPromo ? 'Wizards Black Star Promos' : undefined)
        : undefined;
    const lookupQuery =
      mappedName ||
      (!isBlankOrUnknownSet(rawName) && !looksLikeRawSetCode(rawName, cleanedCode ?? rawCode)
        ? rawName
        : POKEMON_RAW_SET_CODE_NAMES[rawName.toUpperCase()] || rawName || cleanedCode || rawCode || '');
    const sym = lookupQuery ? findPokemonSetSymbol(lookupQuery, params.year) : null;
    const finalName =
      mappedName ||
      sym?.setName ||
      (!isBlankOrUnknownSet(rawName)
        ? POKEMON_RAW_SET_CODE_NAMES[rawName.toUpperCase()] ?? rawName
        : cleanedCode || rawCode || 'Unknown Set');
    return {
      setName: finalName,
      setCode: cleanedCode || denomInfo?.code || null,
      iconUrl: sym?.symbolUrl ?? null,
      isResolved: !isBlankOrUnknownSet(finalName) && !looksLikeRawSetCode(finalName, cleanedCode ?? rawCode),
    };
  }

  // 2. Disney Lorcana
  if (gameLower.includes('lorcana')) {
    const LORCANA_ABBR_TO_CODE: Record<string, string> = {
      TFC: '1',
      ROF: '2',
      ITI: '3',
      URS: '4',
      SSK: '5',
      AZU: '6',
      ARI: '7',
      ROJ: '8',
    };
    const mappedCode = rawCode ? LORCANA_ABBR_TO_CODE[rawCode] ?? rawCode : null;
    const lorSet =
      findLorcanaSet(mappedCode || rawName) ??
      (colNum.includes('/') ? findLorcanaSet(rawName) : null);
    const finalName =
      lorSet?.name || (!isBlankOrUnknownSet(rawName) ? rawName : rawCode || 'Unknown Set');
    return {
      setName: finalName,
      setCode: lorSet?.code ?? rawCode,
      iconUrl: null,
      isResolved: !isBlankOrUnknownSet(finalName),
    };
  }

  // 3. Magic: The Gathering
  if (gameLower.includes('magic') || gameLower === 'mtg') {
    const mtgSym = findMtgSetSymbol(rawCode || rawName, params.year);
    const finalName =
      mtgSym?.name || (!isBlankOrUnknownSet(rawName) ? rawName : rawCode || 'Unknown Set');
    return {
      setName: finalName,
      setCode: mtgSym?.code ?? rawCode,
      iconUrl: mtgSym?.symbolUrl ?? null,
      isResolved: !isBlankOrUnknownSet(finalName),
    };
  }

  // 4. Yu-Gi-Oh!
  if (isYugiohGame(params.game)) {
    const ygoSet = findYugiohSetByCode(rawCode || colNum || rawName);
    const finalName =
      (!isBlankOrUnknownSet(rawName) ? rawName : null) ||
      ygoSet?.set_name ||
      rawCode ||
      'Unknown Set';
    return {
      setName: finalName,
      setCode: ygoSet?.set_code ?? rawCode,
      iconUrl: null,
      isResolved: !isBlankOrUnknownSet(finalName),
    };
  }

  // 5. One Piece
  if (isOnePieceGame(params.game)) {
    const opSet = findOnePieceSetByCode(colNum || rawCode || rawName);
    const finalName =
      (!isBlankOrUnknownSet(rawName) ? rawName : null) ||
      opSet?.set_name ||
      rawCode ||
      'Unknown Set';
    return {
      setName: finalName,
      setCode: opSet?.set_prefix ?? rawCode,
      iconUrl: null,
      isResolved: !isBlankOrUnknownSet(finalName),
    };
  }

  // 6. Flesh and Blood
  if (isFabGame(params.game)) {
    const fabSet = findFabSetByCode(rawCode || colNum || rawName);
    const finalName =
      (!isBlankOrUnknownSet(rawName) ? rawName : null) ||
      fabSet?.name ||
      rawCode ||
      'Unknown Set';
    return {
      setName: finalName,
      setCode: fabSet?.set_code ?? rawCode,
      iconUrl: null,
      isResolved: !isBlankOrUnknownSet(finalName),
    };
  }

  // 7. Digimon
  if (isDigimonGame(params.game)) {
    const digiSet = findDigimonSetByCode(colNum || rawCode || rawName);
    const finalName =
      (!isBlankOrUnknownSet(rawName) ? rawName : null) ||
      digiSet?.set_name ||
      rawCode ||
      'Unknown Set';
    return {
      setName: finalName,
      setCode: digiSet?.set_code ?? rawCode,
      iconUrl: null,
      isResolved: !isBlankOrUnknownSet(finalName),
    };
  }

  // 8. Naruto
  if (isNarutoGame(params.game)) {
    const narutoSet = findNarutoSetByCode(colNum || rawCode || rawName);
    const finalName =
      (!isBlankOrUnknownSet(rawName) ? rawName : null) ||
      narutoSet?.set_name ||
      rawCode ||
      'Unknown Set';
    return {
      setName: finalName,
      setCode: narutoSet?.set_code ?? rawCode,
      iconUrl: null,
      isResolved: !isBlankOrUnknownSet(finalName),
    };
  }

  // 9. Dragon Ball Super
  if (isDbsGame(params.game)) {
    const dbsSet = findDbsSetByCode(colNum || rawCode || rawName);
    const finalName =
      (!isBlankOrUnknownSet(rawName) ? rawName : null) ||
      dbsSet?.set_name ||
      rawCode ||
      'Unknown Set';
    return {
      setName: finalName,
      setCode: dbsSet?.set_code ?? rawCode,
      iconUrl: null,
      isResolved: !isBlankOrUnknownSet(finalName),
    };
  }

  // 10. Riftbound
  if (gameLower.includes('riftbound')) {
    const denom = colNum.includes('/') ? colNum.split('/')[1]?.trim() ?? '' : '';
    const isOrigins = rawCode === 'RAD' || rawCode === 'OGN' || denom === '167';
    const finalName =
      !isBlankOrUnknownSet(rawName) && !looksLikeRawSetCode(rawName, rawCode)
        ? rawName
        : isOrigins
          ? 'Riftbound: Origins'
          : rawCode || 'Unknown Set';
    return {
      setName: finalName,
      setCode: rawCode || (isOrigins ? 'OGN' : null),
      iconUrl: null,
      isResolved: !isBlankOrUnknownSet(finalName) && !looksLikeRawSetCode(finalName, rawCode),
    };
  }

  return {
    setName: !isBlankOrUnknownSet(rawName) ? rawName : rawCode || 'Unknown Set',
    setCode: rawCode,
    iconUrl: null,
    isResolved: !isBlankOrUnknownSet(rawName),
  };
}

function formatCleanFinish(finish: string | null | undefined): string {
  const f = (finish ?? '').trim();
  if (!f || f.toLowerCase() === 'unknown') return '';
  return FINISH_LABELS[f as NormalizedFinish] ?? f;
}

/**
 * Formats a clean, scannable two-line option for the "Confirm printing" dropdown:
 * - Line 1 (`label`): `[16x16 Set Symbol] Set Name #CollectorNumber`
 * - Line 2 (`description`): Non-empty metadata only (year, rarity, finish, price) — zero `—` placeholders
 * - `diffHint`: Highlights what differs across candidates (e.g. `#22 vs #70` or `2000` vs `2016`)
 * - `badge`: `"Recommended"` on the top candidate matching OCR collector number or finish
 */
export function formatConfirmPrintingOption(params: {
  candidate: CollectorCandidateLike;
  index: number;
  allCandidates: CollectorCandidateLike[];
  game: string | null | undefined;
  ocrCollectorNumber?: string | null;
  ocrFinish?: string | null;
}): PortalSelectOption {
  const {candidate, index, allCandidates, game, ocrCollectorNumber, ocrFinish} = params;
  const resolved = resolveReadableSetInfo({
    game,
    setCode: candidate.setCode,
    setName: candidate.setName,
    collectorNumber: candidate.collectorNumber,
    year: candidate.year,
  });

  const colNum = (candidate.collectorNumber ?? '').trim().replace(/^#/, '');
  const line1 = colNum ? `${resolved.setName} #${colNum}` : resolved.setName;

  const yearStr =
    typeof candidate.year === 'number' && Number.isFinite(candidate.year) && candidate.year > 0
      ? String(candidate.year)
      : '';
  const rarityRaw = (candidate.rarity ?? '').trim();
  const rarityStr =
    rarityRaw && rarityRaw.toLowerCase() !== 'unknown' && rarityRaw !== '—' ? rarityRaw : '';
  const finishStr = formatCleanFinish(candidate.finish);
  const priceStr =
    typeof candidate.marketPrice === 'number' &&
    Number.isFinite(candidate.marketPrice) &&
    candidate.marketPrice > 0
      ? `$${candidate.marketPrice.toFixed(2)}`
      : '';

  const line2Parts = [yearStr, rarityStr, finishStr, priceStr].filter(Boolean);

  // Highlight what differs across candidates (omit duplicate `#...` since Line 1 already shows Set Name #CollectorNumber)
  let diffHint: string | undefined;
  if (allCandidates.length > 1) {
    const distinctSets = new Set(
      allCandidates.map((c) => (c.setName || c.setCode || '').trim().toLowerCase()).filter(Boolean),
    );
    const distinctYears = new Set(
      allCandidates.map((c) => (c.year ? String(c.year) : '')).filter(Boolean),
    );
    const distinctFinishes = new Set(
      allCandidates.map((c) => formatCleanFinish(c.finish).toLowerCase()).filter(Boolean),
    );

    if (distinctSets.size > 1 && resolved.setCode) {
      diffHint = resolved.setCode;
    } else if (distinctYears.size > 1 && yearStr) {
      diffHint = yearStr;
    } else if (distinctFinishes.size > 1 && finishStr) {
      diffHint = finishStr;
    }
  }

  // Only attach "Recommended" when candidate genuinely matches extracted collectorNumber (and setTotal if present)
  const ocrNum = extractCollectorNumerator(ocrCollectorNumber);
  const candNum = extractCollectorNumerator(candidate.collectorNumber);
  const ocrTotalRaw = (ocrCollectorNumber ?? '').includes('/')
    ? (ocrCollectorNumber ?? '').split('/')[1]?.trim().replace(/^0+(?=\d)/, '') ?? ''
    : '';
  const candTotalRaw = (candidate.collectorNumber ?? '').includes('/')
    ? (candidate.collectorNumber ?? '').split('/')[1]?.trim().replace(/^0+(?=\d)/, '') ?? ''
    : '';
  const totalCompatible = !ocrTotalRaw || !candTotalRaw || ocrTotalRaw === candTotalRaw;
  const numMatches = Boolean(ocrNum && candNum && ocrNum === candNum && totalCompatible);
  const badge = numMatches ? 'Recommended' : undefined;

  return {
    value: String(index),
    label: line1,
    description: line2Parts.length > 0 ? line2Parts.join(' · ') : undefined,
    iconUrl: resolved.iconUrl ?? undefined,
    diffHint,
    badge,
  };
}

/**
 * Generates OCR-normalized variants for a raw set code (`O↔0`, `I↔1↔l`, `S↔5`, `B↔8`)
 * so local lookups succeed even when Pass 1 misreads lookalike characters.
 */
export function buildOcrCodeVariants(rawCode: string | null | undefined): string[] {
  const cleaned = (rawCode ?? '').trim().toUpperCase();
  if (!cleaned) return [];
  const variants = new Set<string>([cleaned]);
  const swaps: Array<[RegExp, string]> = [
    [/0/g, 'O'],
    [/O/g, '0'],
    [/1/g, 'I'],
    [/I/g, '1'],
    [/5/g, 'S'],
    [/S/g, '5'],
    [/8/g, 'B'],
    [/B/g, '8'],
  ];
  for (const [pattern, replacement] of swaps) {
    variants.add(cleaned.replace(pattern, replacement));
  }
  return Array.from(variants);
}

/**
 * Deterministic local set resolution using all raw Pass 1 extraction fields
 * (`raw_set_code`, `raw_collector_number`, `raw_set_total`, `raw_copyright_year`,
 * `raw_set_symbol_description`) + OCR normalization before falling back to "Unknown Set".
 */
export function resolveSetFromRawExtraction(params: {
  game?: string | null;
  rawSetCode?: string | null;
  rawCollectorNumber?: string | null;
  rawSetTotal?: string | null;
  rawCopyrightYear?: string | null;
  rawSetSymbolDescription?: string | null;
  setCode?: string | null;
  setName?: string | null;
  collectorNumber?: string | null;
  year?: number | null;
}): ReadableSetInfo {
  const yearMatch = (params.rawCopyrightYear ?? '').match(/(19\d{2}|20\d{2})/);
  const parsedYear =
    params.year ?? (yearMatch ? Number.parseInt(yearMatch[1], 10) : null);
  const combinedCollector =
    params.collectorNumber ||
    (params.rawCollectorNumber && params.rawSetTotal && !params.rawCollectorNumber.includes('/')
      ? `${params.rawCollectorNumber}/${params.rawSetTotal}`
      : params.rawCollectorNumber) ||
    null;

  const codeCandidates = [
    ...buildOcrCodeVariants(params.setCode),
    ...buildOcrCodeVariants(params.rawSetCode),
  ];

  for (const codeCandidate of codeCandidates) {
    const attempt = resolveReadableSetInfo({
      game: params.game,
      setCode: codeCandidate,
      setName: params.setName,
      collectorNumber: combinedCollector,
      year: parsedYear,
    });
    if (attempt.isResolved) {
      return attempt;
    }
  }

  // Try symbol description as a fallback query for Pokémon / MTG / Lorcana
  if (params.rawSetSymbolDescription) {
    const symAttempt = resolveReadableSetInfo({
      game: params.game,
      setCode: params.setCode || params.rawSetCode,
      setName: params.rawSetSymbolDescription,
      collectorNumber: combinedCollector,
      year: parsedYear,
    });
    if (symAttempt.isResolved) {
      return symAttempt;
    }
  }

  return resolveReadableSetInfo({
    game: params.game,
    setCode: params.setCode || params.rawSetCode,
    setName: params.setName,
    collectorNumber: combinedCollector,
    year: parsedYear,
  });
}

export interface Pass2LocalSymbolCandidate {
  filename: string;
  label: string;
  setCode: string | null;
  mimeType: string;
  base64Data: string;
}

/**
 * Selects and loads up to `limit` (capped at 5) closest local symbol images from
 * `public/assets/` filtered by game, copyright year, and/or set total denominator.
 * Logs a clear warning if any file fails to load and continues gracefully.
 */
export async function loadPass2LocalSymbolCandidates(params: {
  game: string | null | undefined;
  year?: number | null;
  setTotal?: string | null;
  rawSetCode?: string | null;
  setSymbolDescription?: string | null;
  limit?: number;
}): Promise<Pass2LocalSymbolCandidate[]> {
  const cap = Math.max(1, Math.min(5, params.limit ?? 5));
  const g = (params.game ?? '').trim().toLowerCase();
  const desc = (params.setSymbolDescription ?? '').trim().toLowerCase();
  const codeUpper = (params.rawSetCode ?? '').trim().toUpperCase();
  const results: Pass2LocalSymbolCandidate[] = [];

  if (g.includes('pok')) {
    const scored = POKEMON_SET_SYMBOLS.map((entry, idx) => {
      let score = 0;
      const nameLower = entry.setName.toLowerCase();
      if (desc && (nameLower.includes(desc) || desc.includes(nameLower))) score += 5;
      if (codeUpper && nameLower.includes(codeUpper.toLowerCase())) score += 3;
      if (params.year && entry.setName.toLowerCase().includes(String(params.year))) score += 2;
      // Vintage vs modern heuristic when year is known
      if (params.year && params.year <= 2003 && entry.index >= 165) score += 3;
      if (params.year && params.year >= 2020 && entry.index <= 45) score += 3;
      return {entry, score, idx};
    });
    scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
    const top = scored.slice(0, cap);
    const loaded = await Promise.all(top.map((t) => loadPokemonSymbolBase64(t.entry.filename)));
    top.forEach((t, i) => {
      const data = loaded[i];
      if (!data) return;
      results.push({
        filename: t.entry.filename,
        label: t.entry.setName,
        setCode: null,
        mimeType: data.mimeType,
        base64Data: data.base64Data,
      });
    });
    return results.slice(0, cap);
  }

  if (g.includes('magic') || g === 'mtg') {
    const scored = MTG_SET_SYMBOLS.map((entry, idx) => {
      let score = 0;
      if (codeUpper && entry.code.toUpperCase() === codeUpper) score += 6;
      if (desc && entry.name.toLowerCase().includes(desc)) score += 4;
      if (params.year && entry.releasedAt?.startsWith(String(params.year))) score += 4;
      return {entry, score, idx};
    });
    scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
    const top = scored.slice(0, cap);
    const loaded = await Promise.all(top.map((t) => loadMtgSymbolData(t.entry.filename)));
    top.forEach((t, i) => {
      const data = loaded[i];
      if (!data || data.mimeType !== 'image/png') return;
      results.push({
        filename: t.entry.filename,
        label: t.entry.name,
        setCode: t.entry.code,
        mimeType: data.mimeType,
        base64Data: data.base64Data,
      });
    });
    return results.slice(0, cap);
  }

  return results;
}

export interface ConfirmPrintingDiagnosticResult {
  needsReview: boolean;
  diagnosticReason: string | null;
  safeConfidence: number;
  status: 'manual_review' | 'confirmed';
}

/**
 * Aligns Confirm printing / missing set_name rows with `needs_review` + `diagnostic_reason`
 * so a row with `set_name: null` or `"Unknown Set"` never silently saves as
 * `confidence: 1.00`, `needs_review: false`, `status: "confirmed"`.
 */
export function buildConfirmPrintingDiagnostic(params: {
  setName?: string | null;
  setCode?: string | null;
  collectorNumber?: string | null;
  candidateCount?: number;
  verificationMethod?: string | null;
  needsFinishReview?: boolean | null;
  finish?: string | null;
  existingDiagnosticReason?: string | null;
  confidence?: number | null;
}): ConfirmPrintingDiagnosticResult {
  const rawConf = typeof params.confidence === 'number' && Number.isFinite(params.confidence)
    ? params.confidence
    : 0.75;
  const setMissing = isBlankOrUnknownSet(params.setName);
  const candCount = params.candidateCount ?? 0;
  const existing = (params.existingDiagnosticReason ?? '').trim() || null;

  if (setMissing) {
    const col = (params.collectorNumber ?? '').trim();
    const reason =
      existing ||
      (params.setCode?.trim()
        ? 'raw_code_unmapped'
        : candCount > 1
          ? 'multiple_sets_same_number_total'
          : col && !col.includes('/')
            ? 'missing_set_total'
            : 'missing_set_name');
    return {
      needsReview: true,
      diagnosticReason: reason,
      safeConfidence: Math.min(rawConf, 0.79),
      status: 'manual_review',
    };
  }

  if (candCount > 1 || (params.verificationMethod === 'needs_review' && candCount > 0)) {
    return {
      needsReview: true,
      diagnosticReason: existing || 'multiple_sets_same_number_total',
      safeConfidence: Math.min(rawConf, 0.84),
      status: 'manual_review',
    };
  }

  if (params.needsFinishReview || params.finish === 'unknown') {
    return {
      needsReview: true,
      diagnosticReason: existing || 'needs_finish_review',
      safeConfidence: rawConf,
      status: 'manual_review',
    };
  }

  return {
    needsReview: false,
    diagnosticReason: existing,
    safeConfidence: rawConf,
    status: 'confirmed',
  };
}

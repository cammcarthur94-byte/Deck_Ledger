import type {PortalSelectOption} from '@/src/components/ui/PortalSelect';
import {findDbsSetByCode, isDbsGame} from '@/src/lib/scanning/dbsReferences';
import {findDigimonSetByCode, isDigimonGame} from '@/src/lib/scanning/digimonReferences';
import {findFabSetByCode, isFabGame} from '@/src/lib/scanning/fabReferences';
import {FINISH_LABELS, type NormalizedFinish} from '@/src/lib/scanning/foil-detection';
import {findLorcanaSet} from '@/src/lib/scanning/lorcanaReferences';
import {findMtgSetSymbol} from '@/src/lib/scanning/mtgSetSymbols';
import {findNarutoSetByCode, isNarutoGame} from '@/src/lib/scanning/narutoReferences';
import {findOnePieceSetByCode, isOnePieceGame} from '@/src/lib/scanning/onepieceReferences';
import {findPokemonSetSymbol} from '@/src/lib/scanning/pokemonSetSymbols';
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
  CEL25: 'Celebrations',
  PGO: 'Pokémon GO',
  SV01: 'Scarlet & Violet',
  SV1: 'Scarlet & Violet',
  SV02: 'Paldea Evolved',
  SV2: 'Paldea Evolved',
  SV03: 'Obsidian Flames',
  SV3: 'Obsidian Flames',
  'SV03.5': '151',
  'SV3.5': '151',
  SV04: 'Paradox Rift',
  SV4: 'Paradox Rift',
  'SV04.5': 'Paldean Fates',
  'SV4.5': 'Paldean Fates',
  SV05: 'Temporal Forces',
  SV5: 'Temporal Forces',
  SV06: 'Twilight Masquerade',
  SV6: 'Twilight Masquerade',
  'SV06.5': 'Shrouded Fable',
  'SV6.5': 'Shrouded Fable',
  SV07: 'Stellar Crown',
  SV7: 'Stellar Crown',
  SV08: 'Surging Sparks',
  SV8: 'Surging Sparks',
  'SV08.5': 'Prismatic Evolutions',
  'SV8.5': 'Prismatic Evolutions',
  SV09: 'Journey Together',
  SV9: 'Journey Together',
  SV10: 'Destined Rivals',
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
 * Filters candidate printings by extracted collector number (ignoring leading zeros and `/total`).
 * Falls back to the full candidate list if no candidates match.
 */
export function filterCandidatesByCollectorNumber<T extends CollectorCandidateLike>(
  candidates: T[],
  collectorNumber: string | null | undefined,
  setCode?: string | null,
): T[] {
  if (candidates.length <= 1) return candidates;
  const target = extractCollectorNumerator(collectorNumber);
  if (!target) return candidates;

  const byNum = candidates.filter((c) => {
    const candNum = extractCollectorNumerator(c.collectorNumber);
    return candNum !== '' && candNum === target;
  });

  if (byNum.length === 0) return candidates;
  if (byNum.length === 1) return byNum;

  const normalizedSet = (setCode ?? '').trim().toUpperCase();
  if (normalizedSet) {
    const byNumAndSet = byNum.filter(
      (c) => (c.setCode ?? '').trim().toUpperCase() === normalizedSet,
    );
    if (byNumAndSet.length > 0) return byNumAndSet;
  }

  return byNum;
}

/**
 * Attempts to auto-resolve a unique candidate by collector number before showing "Confirm printing".
 * Returns `{ resolved, filteredCandidates }`.
 */
export function autoResolveUniqueCandidateByCollectorNumber<T extends CollectorCandidateLike>(params: {
  candidates: T[];
  collectorNumber: string | null | undefined;
  setCode?: string | null;
  cardName?: string | null;
}): {resolved: T | null; filteredCandidates: T[]} {
  const filtered = filterCandidatesByCollectorNumber(
    params.candidates,
    params.collectorNumber,
    params.setCode,
  );
  if (filtered.length !== 1) {
    return {resolved: null, filteredCandidates: filtered};
  }
  const only = filtered[0];
  const targetName = (params.cardName ?? '').trim().toLowerCase();
  const candName = (only.cardName ?? '').trim().toLowerCase();
  if (targetName && candName) {
    const sameOrPrefix =
      candName === targetName ||
      candName.includes(targetName) ||
      targetName.includes(candName);
    if (!sameOrPrefix) {
      return {resolved: null, filteredCandidates: filtered};
    }
  }
  return {resolved: only, filteredCandidates: filtered};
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
    const mappedName = rawCode ? POKEMON_RAW_SET_CODE_NAMES[rawCode] : undefined;
    const lookupQuery =
      mappedName ||
      (!isBlankOrUnknownSet(rawName) && !looksLikeRawSetCode(rawName, rawCode)
        ? rawName
        : POKEMON_RAW_SET_CODE_NAMES[rawName.toUpperCase()] || rawName || rawCode || '');
    const sym = lookupQuery ? findPokemonSetSymbol(lookupQuery, params.year) : null;
    const finalName =
      mappedName ||
      sym?.setName ||
      (!isBlankOrUnknownSet(rawName)
        ? POKEMON_RAW_SET_CODE_NAMES[rawName.toUpperCase()] ?? rawName
        : rawCode || 'Unknown Set');
    return {
      setName: finalName,
      setCode: rawCode,
      iconUrl: sym?.symbolUrl ?? null,
      isResolved: !isBlankOrUnknownSet(finalName) && !looksLikeRawSetCode(finalName, rawCode),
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

  // Highlight what differs across candidates so the user can tell them apart at a glance
  let diffHint: string | undefined;
  if (allCandidates.length > 1) {
    const distinctSets = new Set(
      allCandidates.map((c) => (c.setName || c.setCode || '').trim().toLowerCase()).filter(Boolean),
    );
    const distinctNums = new Set(
      allCandidates.map((c) => extractCollectorNumerator(c.collectorNumber)).filter(Boolean),
    );
    const distinctYears = new Set(
      allCandidates.map((c) => (c.year ? String(c.year) : '')).filter(Boolean),
    );
    const distinctFinishes = new Set(
      allCandidates.map((c) => formatCleanFinish(c.finish).toLowerCase()).filter(Boolean),
    );

    if (distinctNums.size > 1 && colNum) {
      diffHint = `#${colNum}`;
    } else if (distinctSets.size > 1 && resolved.setCode) {
      diffHint = resolved.setCode;
    } else if (distinctYears.size > 1 && yearStr) {
      diffHint = yearStr;
    } else if (distinctFinishes.size > 1 && finishStr) {
      diffHint = finishStr;
    }
  }

  // Subtle "Recommended" badge on the top candidate when it closely matches OCR collector # or finish
  const ocrNum = extractCollectorNumerator(ocrCollectorNumber);
  const candNum = extractCollectorNumerator(candidate.collectorNumber);
  const numMatches = Boolean(ocrNum && candNum && ocrNum === candNum);
  const finishMatches = Boolean(
    ocrFinish &&
      candidate.finish &&
      ocrFinish.trim().toLowerCase() === candidate.finish.trim().toLowerCase(),
  );
  const badge = index === 0 && (numMatches || finishMatches) ? 'Recommended' : undefined;

  return {
    value: String(index),
    label: line1,
    description: line2Parts.length > 0 ? line2Parts.join(' · ') : undefined,
    iconUrl: resolved.iconUrl ?? undefined,
    diffHint,
    badge,
  };
}

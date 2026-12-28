import {
  findUnionArenaSet,
  normalizeUnionArenaRarity,
  parseUnionArenaCardCode,
  type UnionArenaParallelStars,
} from '@/src/lib/scanning/unionarenaReferences';

export interface PrintingCandidateLike {
  catalogId?: string | null;
  cardName?: string | null;
  setCode?: string | null;
  setName?: string | null;
  collectorNumber?: string | null;
  rarity?: string | null;
  parallel_stars?: UnionArenaParallelStars | null;
  finish?: string | null;
  allowedFinishes?: string[];
  language?: string | null;
  year?: number | null;
  imageUrl?: string | null;
  marketPrice?: number | null;
  source?: string | null;
}

export type CanonicalPrintingGameKey =
  | 'pokemon'
  | 'mtg'
  | 'yugioh'
  | 'lorcana'
  | 'onepiece'
  | 'fab'
  | 'swu'
  | 'digimon'
  | 'dbs'
  | 'naruto'
  | 'riftbound'
  | 'unionarena'
  | 'sports'
  | 'generic';

export interface GamePrintingConfig {
  key: CanonicalPrintingGameKey;
  /** Whether full hyphenated/prefixed code (e.g. OP05-042, LOB-EN001, BT14-012, WTR001) is primary */
  usesFullPrefixedCode: boolean;
  /** Whether collector numbers use number/total denominators (e.g. 158/214, 2/204, 001/252) */
  usesSetTotalDenominator: boolean;
  /** Strip trailing EN from set codes (e.g. MEWEN -> MEW) */
  stripTrailingEnOnSetCode: boolean;
  /** Exclude digital-only sets by default */
  isDigitalSetCode: (setCode: string) => boolean;
}

const DIGITAL_POKEMON_POCKET_CODES = new Set([
  'A1',
  'A1A',
  'A2',
  'A2A',
  'A2B',
  'A3',
  'A3A',
  'A4',
  'A4A',
  'P-A',
  'PA',
]);

const DIGITAL_MTG_ARENA_CODES = new Set([
  'ANB',
  'ANA',
  'OANA',
  'Y22',
  'Y23',
  'Y24',
  'Y25',
  'YMID',
  'YVOW',
  'YNEO',
  'YSNC',
  'YDMU',
  'YBRO',
  'YONE',
  'YMOM',
  'YWOE',
  'YLCI',
  'YMKM',
  'YOTJ',
  'YBLB',
  'YDSK',
  'YDFT',
  'YTDM',
  'J21',
  'HBG',
  'SIR',
  'PIO',
]);

export function isDigitalSetForGame(
  game: string | null | undefined,
  setCode: string | null | undefined,
): boolean {
  const code = (setCode ?? '').trim().toUpperCase();
  if (!code) return false;
  const key = resolveCanonicalPrintingGameKey(game);
  return GAME_PRINTING_CONFIGS[key].isDigitalSetCode(code);
}

export const GAME_PRINTING_CONFIGS: Record<CanonicalPrintingGameKey, GamePrintingConfig> = {
  pokemon: {
    key: 'pokemon',
    usesFullPrefixedCode: false,
    usesSetTotalDenominator: true,
    stripTrailingEnOnSetCode: true,
    isDigitalSetCode: (code) =>
      DIGITAL_POKEMON_POCKET_CODES.has(code) || /^A\d+[A-Z]?$/.test(code),
  },
  mtg: {
    key: 'mtg',
    usesFullPrefixedCode: false,
    usesSetTotalDenominator: true,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: (code) =>
      DIGITAL_MTG_ARENA_CODES.has(code) || /^Y\d{2}$/.test(code) || /^Y[A-Z]{3}$/.test(code),
  },
  yugioh: {
    key: 'yugioh',
    usesFullPrefixedCode: true,
    usesSetTotalDenominator: false,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  lorcana: {
    key: 'lorcana',
    usesFullPrefixedCode: false,
    usesSetTotalDenominator: true,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  onepiece: {
    key: 'onepiece',
    usesFullPrefixedCode: true,
    usesSetTotalDenominator: false,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  fab: {
    key: 'fab',
    usesFullPrefixedCode: true,
    usesSetTotalDenominator: false,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  swu: {
    key: 'swu',
    usesFullPrefixedCode: false,
    usesSetTotalDenominator: true,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  digimon: {
    key: 'digimon',
    usesFullPrefixedCode: true,
    usesSetTotalDenominator: false,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  dbs: {
    key: 'dbs',
    usesFullPrefixedCode: true,
    usesSetTotalDenominator: false,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  naruto: {
    key: 'naruto',
    usesFullPrefixedCode: true,
    usesSetTotalDenominator: false,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  riftbound: {
    key: 'riftbound',
    usesFullPrefixedCode: true,
    usesSetTotalDenominator: true,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  unionarena: {
    key: 'unionarena',
    usesFullPrefixedCode: true,
    usesSetTotalDenominator: false,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  sports: {
    key: 'sports',
    usesFullPrefixedCode: false,
    usesSetTotalDenominator: false,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
  generic: {
    key: 'generic',
    usesFullPrefixedCode: false,
    usesSetTotalDenominator: true,
    stripTrailingEnOnSetCode: false,
    isDigitalSetCode: () => false,
  },
};

export function resolveCanonicalPrintingGameKey(
  game: string | null | undefined,
): CanonicalPrintingGameKey {
  const g = (game ?? '').trim().toLowerCase();
  if (!g) return 'generic';
  if (g.includes('pok')) return 'pokemon';
  if (g.includes('magic') || g === 'mtg') return 'mtg';
  if (g.includes('yugioh') || g.includes('yu-gi-oh')) return 'yugioh';
  if (g.includes('lorcana')) return 'lorcana';
  if (g.includes('one piece') || g === 'onepiece') return 'onepiece';
  if (g.includes('flesh') || g === 'fab') return 'fab';
  if (g.includes('star wars') || g === 'swu') return 'swu';
  if (g.includes('digimon')) return 'digimon';
  if (g.includes('dragon ball') || g === 'dbs') return 'dbs';
  if (g.includes('naruto')) return 'naruto';
  if (g.includes('riftbound')) return 'riftbound';
  if (g.includes('union arena') || g === 'unionarena' || g === 'ua') return 'unionarena';
  if (g.includes('sport')) return 'sports';
  return 'generic';
}

function normalizeOcrSkeleton(raw: string): string {
  return raw
    .trim()
    .replace(/l/g, 'I')
    .toUpperCase()
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
    .replace(/5/g, 'S')
    .replace(/8/g, 'B');
}

export function stripLeadingZerosToken(raw: string | null | undefined): string {
  const s = (raw ?? '').trim().replace(/^#/, '').toUpperCase();
  if (!s) return '';
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}

export function parsePrintedIdentifier(
  collectorNumber: string | null | undefined,
  setCode?: string | null,
  stripTrailingEn = false,
): {
  num: string;
  total: string;
  fullCode: string;
  normalizedSetCode: string;
  prefixFromNum: string;
  seriesCode?: string | null;
} {
  const cleanedCol = (collectorNumber ?? '').trim().replace(/^#/, '').toUpperCase();
  const uaParsed = parseUnionArenaCardCode(cleanedCol);
  if (uaParsed) {
    const normCode = (setCode ?? '').trim().toUpperCase();
    return {
      num: uaParsed.canonicalCode,
      total: '',
      fullCode: uaParsed.canonicalCode,
      normalizedSetCode: normCode || uaParsed.setCode,
      prefixFromNum: uaParsed.setCode || uaParsed.seriesCode || '',
      seriesCode: uaParsed.seriesCode,
    };
  }

  const parts = cleanedCol.split('/');
  const left = parts[0]?.trim() ?? '';
  const right = parts[1]?.trim() ?? '';

  // For hyphenated full codes like OP05-042, BT14-012, LOB-EN001
  const prefixFromNum = left.includes('-')
    ? left.split('-')[0]?.trim() ?? ''
    : /^[A-Z]{2,5}\d{2,4}$/.test(left)
      ? left.replace(/\d+$/, '')
      : '';

  let normCode = (setCode ?? '').trim().toUpperCase();
  if (stripTrailingEn) {
    normCode = normCode.replace(/^([A-Z0-9]{2,5})EN$/, '$1');
  }

  return {
    num: stripLeadingZerosToken(left),
    total: stripLeadingZerosToken(right),
    fullCode: left,
    normalizedSetCode: normCode || prefixFromNum,
    prefixFromNum,
  };
}

export interface ResolvePrintingCandidatesParams<T extends PrintingCandidateLike> {
  game: string | null | undefined;
  candidates: T[];
  cardName?: string | null;
  setCode?: string | null;
  setName?: string | null;
  collectorNumber?: string | null;
  rarity?: string | null;
  parallelStars?: UnionArenaParallelStars | null;
  year?: number | null;
  includeDigitalSets?: boolean;
  limit?: number;
}

export interface ResolvePrintingCandidatesResult<T extends PrintingCandidateLike> {
  tier: 1 | 2 | 3 | 0;
  candidates: T[];
  autoConfirmed: T | null;
  recommendedIndex: number | null;
  diagnosticReason:
    | 'multiple_sets_same_number_total'
    | 'missing_set_total'
    | 'uncertain_parallel_stars'
    | 'catalog_miss'
    | null;
}

/**
 * Shared multi-game printing candidate resolver:
 * 1. Parses extracted identifier (preserving `/total`, prefixes, and OCR swaps).
 * 2. Excludes digital-only sets (TCG Pocket, MTG Arena) unless requested or no physical match exists.
 * 3. Scores & tiers candidates (Tier 1: exact set + number + total/fullCode; Tier 2: exact number + total + year; Tier 3: exact number or set).
 * 4. Auto-confirms when the highest non-empty tier has 1 exact physical printing.
 * 5. Slices to `limit` (default 5) only AFTER ranking, and gates `Recommended` strictly on actual collector/code match.
 */
export function resolvePrintingCandidates<T extends PrintingCandidateLike>(
  params: ResolvePrintingCandidatesParams<T>,
): ResolvePrintingCandidatesResult<T> {
  const limit = Math.max(1, params.limit ?? 5);
  const gameKey = resolveCanonicalPrintingGameKey(params.game);
  const config = GAME_PRINTING_CONFIGS[gameKey];

  const all = params.candidates ?? [];
  if (all.length === 0) {
    return {
      tier: 0,
      candidates: [],
      autoConfirmed: null,
      recommendedIndex: null,
      diagnosticReason: 'catalog_miss',
    };
  }

  // Filter out digital-only sets unless requested or no physical candidates exist
  const physical = params.includeDigitalSets
    ? all
    : all.filter((c) => !config.isDigitalSetCode((c.setCode ?? '').trim().toUpperCase()));
  const pool = physical.length > 0 ? physical : all;

  const target = parsePrintedIdentifier(
    params.collectorNumber,
    params.setCode,
    config.stripTrailingEnOnSetCode,
  );
  const targetCodeSkel = target.normalizedSetCode
    ? normalizeOcrSkeleton(target.normalizedSetCode)
    : '';
  const targetSetName = (params.setName ?? '').trim().toLowerCase();

  const matchesSet = (c: T): boolean => {
    const cRawCode = (c.setCode ?? '').trim().toUpperCase();
    const cCode = config.stripTrailingEnOnSetCode
      ? cRawCode.replace(/^([A-Z0-9]{2,5})EN$/, '$1')
      : cRawCode;
    const cName = (c.setName ?? '').trim().toLowerCase();
    if (target.normalizedSetCode && cCode) {
      if (cCode === target.normalizedSetCode) return true;
      if (normalizeOcrSkeleton(cCode) === targetCodeSkel) return true;
    }
    if (
      targetSetName &&
      cName &&
      (cName === targetSetName || cName.includes(targetSetName) || targetSetName.includes(cName))
    ) {
      return true;
    }
    return false;
  };

  const matchesNameIfPresent = (c: T): boolean => {
    const tName = (params.cardName ?? '').trim().toLowerCase();
    const cName = (c.cardName ?? '').trim().toLowerCase();
    if (!tName || !cName) return true;
    return cName === tName || cName.includes(tName) || tName.includes(cName);
  };

  const tier1: T[] = [];
  const tier2: T[] = [];
  const tier3: T[] = [];

  for (const c of pool) {
    const cand = parsePrintedIdentifier(
      c.collectorNumber,
      c.setCode,
      config.stripTrailingEnOnSetCode,
    );
    const setMatches = matchesSet(c);
    const fullCodeMatches = Boolean(
      config.usesFullPrefixedCode &&
        target.fullCode &&
        cand.fullCode &&
        (cand.fullCode === target.fullCode ||
          normalizeOcrSkeleton(cand.fullCode) === normalizeOcrSkeleton(target.fullCode)),
    );
    const numMatches = Boolean(target.num && cand.num && cand.num === target.num);
    const totalMatches = Boolean(
      !target.total || !cand.total || cand.total === target.total,
    );
    const strictTotalMatches = Boolean(target.total && cand.total && cand.total === target.total);

    if (fullCodeMatches || (setMatches && numMatches && totalMatches)) {
      tier1.push(c);
    } else if (
      gameKey === 'unionarena' &&
      target.seriesCode &&
      cand.seriesCode &&
      target.seriesCode === cand.seriesCode &&
      parseUnionArenaCardCode(cand.fullCode)?.cardNumber ===
        parseUnionArenaCardCode(target.fullCode)?.cardNumber
    ) {
      // Union Arena series fallback (e.g. OCR misread set prefix, but BLC + 041 match)
      tier2.push(c);
    } else if (numMatches && strictTotalMatches) {
      tier2.push(c);
    } else if (numMatches || (setMatches && !target.num)) {
      tier3.push(c);
    }
  }

  // Cross-check Tier 2 with copyright year if multiple candidates exist
  const refineByYear = (list: T[]): T[] => {
    if (list.length <= 1 || !params.year) return list;
    const byYear = list.filter((c) => c.year === params.year);
    return byYear.length > 0 ? byYear : list;
  };

  let winningTier: 1 | 2 | 3 | 0 = 0;
  let ranked: T[] = pool;

  if (tier1.length > 0) {
    winningTier = 1;
    ranked = refineByYear(tier1);
  } else if (tier2.length > 0) {
    winningTier = 2;
    ranked = refineByYear(tier2);
  } else if (tier3.length > 0) {
    winningTier = 3;
    ranked = refineByYear(tier3);
  }

  // Union Arena star-parallel separation: never merge SR, SR*, SR**, SR***
  let uncertainParallelStars = false;
  if (gameKey === 'unionarena' && ranked.length > 0) {
    const getCandStars = (c: T): UnionArenaParallelStars =>
      c.parallel_stars ?? normalizeUnionArenaRarity(c.rarity, c.cardName).parallelStars;
    const explicitStars =
      params.parallelStars !== undefined && params.parallelStars !== null
        ? params.parallelStars
        : params.rarity && /[*★]|parallel|alt/i.test(params.rarity)
          ? normalizeUnionArenaRarity(params.rarity).parallelStars
          : null;

    if (explicitStars !== null) {
      const starMatched = ranked.filter((c) => getCandStars(c) === explicitStars);
      if (starMatched.length > 0) {
        ranked = starMatched;
      }
    } else {
      const distinctStars = new Set(ranked.map(getCandStars));
      if (distinctStars.size > 1) {
        uncertainParallelStars = true;
      }
    }
  }

  const sliced = ranked.slice(0, limit);
  const autoConfirmed =
    !uncertainParallelStars &&
    (winningTier === 1 || winningTier === 2 || (winningTier === 3 && target.num !== '')) &&
    ranked.length === 1 &&
    matchesNameIfPresent(ranked[0])
      ? ranked[0]
      : null;

  const recommendedIndex =
    !autoConfirmed && (winningTier === 1 || winningTier === 2 || (winningTier === 3 && target.num !== ''))
      ? 0
      : null;

  const diagnosticReason = autoConfirmed
    ? null
    : uncertainParallelStars
      ? 'uncertain_parallel_stars'
      : ranked.length > 1 && target.num && target.total
        ? 'multiple_sets_same_number_total'
        : target.num && !target.total && config.usesSetTotalDenominator
          ? 'missing_set_total'
          : 'catalog_miss';

  return {
    tier: winningTier,
    candidates: sliced,
    autoConfirmed,
    recommendedIndex,
    diagnosticReason,
  };
}

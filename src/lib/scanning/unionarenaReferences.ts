import unionArenaSetsData from '@/src/data/unionarena-sets-map.json';

export interface UnionArenaSetEntry {
  set_code: string;
  series_code: string;
  set_name: string;
  language: 'EN' | 'JP';
}

export type UnionArenaParallelStars = 0 | 1 | 2 | 3;

export type UnionArenaBaseRarity =
  | 'C'
  | 'U'
  | 'R'
  | 'SR'
  | 'UR'
  | 'SP'
  | 'AP'
  | 'PcC'
  | 'PcR'
  | 'PcSR';

export interface UnionArenaNormalizedRarity {
  baseRarity: UnionArenaBaseRarity | null;
  parallelStars: UnionArenaParallelStars;
  canonicalRarity: string | null;
}

export interface ParsedUnionArenaCode {
  /** Full canonical code preserving '/', '-', and leading zeros (e.g. "UE01BT/BLC-1-041") */
  canonicalCode: string;
  /** Full set prefix before '/' (e.g. "UE01BT") */
  setCode: string;
  /** Base set code without BT/ST suffix (e.g. "UE01") */
  baseSetCode: string;
  /** 3-letter series code after '/' (e.g. "BLC") */
  seriesCode: string | null;
  /** Volume segment (e.g. "1") */
  volume: string | null;
  /** Card number segment preserving leading zeros (e.g. "041") */
  cardNumber: string;
  /** Auto-detected language from prefix */
  language: 'EN' | 'JP' | null;
}

export const UNION_ARENA_SETS_MAP = unionArenaSetsData as Record<
  string,
  UnionArenaSetEntry
>;

export function isUnionArenaGame(game: string | null | undefined): boolean {
  const g = (game ?? '').trim().toLowerCase();
  return g.includes('union arena') || g === 'unionarena' || g === 'ua';
}

/**
 * Auto-detects EN vs JP from Union Arena set prefix:
 * - UE*, UEX*, UP* -> EN
 * - UA*, EX*, PC* -> JP
 */
export function detectUnionArenaLanguageFromPrefix(
  raw: string | null | undefined,
): 'EN' | 'JP' | null {
  const upper = (raw ?? '').trim().toUpperCase();
  if (!upper) return null;
  if (/^(UEX|UE|UP)\d*/.test(upper)) {
    return 'EN';
  }
  if (/^(UA|EX|PC)\d*/.test(upper)) {
    return 'JP';
  }
  return null;
}

/**
 * Parses `[SET]/[SERIES]-[VOL]-[NUMBER]` (e.g. `UE01BT/BLC-1-041`) preserving `/`, `-`, and leading zeros.
 * Also supports `[SET]-[VOL]-[NUMBER]` or `[SERIES]-[VOL]-[NUMBER]` fallbacks.
 */
export function parseUnionArenaCardCode(
  raw: string | null | undefined,
): ParsedUnionArenaCode | null {
  const cleaned = (raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned) return null;

  // Full format: UE01BT/BLC-1-041 or UA08BT/BLC-1-041 or EX07BT/BLC-2-001
  const fullMatch = cleaned.match(
    /^([A-Z]{2,3}\d{2}(?:BT|ST)?)\/([A-Z0-9]{2,6})-(\d+)-([A-Z0-9]+)$/,
  );
  if (fullMatch) {
    const [, setCode, seriesCode, volume, cardNumber] = fullMatch;
    const baseSetCode = setCode.replace(/(BT|ST)$/, '');
    return {
      canonicalCode: `${setCode}/${seriesCode}-${volume}-${cardNumber}`,
      setCode,
      baseSetCode,
      seriesCode,
      volume,
      cardNumber,
      language: detectUnionArenaLanguageFromPrefix(setCode),
    };
  }

  // Fallback without series or missing prefix: BLC-1-041 or UE01BT-1-041
  const partialMatch = cleaned.match(/^([A-Z0-9]{2,8})-(\d+)-([A-Z0-9]+)$/);
  if (partialMatch) {
    const [, head, volume, cardNumber] = partialMatch;
    const lang = detectUnionArenaLanguageFromPrefix(head);
    const isSetPrefix = lang !== null;
    return {
      canonicalCode: `${head}-${volume}-${cardNumber}`,
      setCode: isSetPrefix ? head : '',
      baseSetCode: isSetPrefix ? head.replace(/(BT|ST)$/, '') : '',
      seriesCode: isSetPrefix ? null : head,
      volume,
      cardNumber,
      language: lang,
    };
  }

  return null;
}

/**
 * Resolves a Union Arena set entry by set code (e.g. `UE01BT` / `UE01`) or 3-letter series fallback (`BLC`).
 */
export function findUnionArenaSet(
  setCodeOrSeries: string | null | undefined,
  preferredLanguage?: 'EN' | 'JP' | null,
): UnionArenaSetEntry | null {
  const raw = (setCodeOrSeries ?? '').trim().toUpperCase();
  if (!raw) return null;

  const parsed = parseUnionArenaCardCode(raw);
  const directKey = parsed?.setCode || raw;
  const baseKey = parsed?.baseSetCode || directKey.replace(/(BT|ST)$/, '');

  if (UNION_ARENA_SETS_MAP[directKey]) {
    return UNION_ARENA_SETS_MAP[directKey];
  }
  if (UNION_ARENA_SETS_MAP[baseKey]) {
    return UNION_ARENA_SETS_MAP[baseKey];
  }

  const series = parsed?.seriesCode || raw;
  if (/^[A-Z0-9]{2,6}$/.test(series)) {
    const matches = Object.values(UNION_ARENA_SETS_MAP).filter(
      (entry) => entry.series_code.toUpperCase() === series,
    );
    if (matches.length > 0) {
      if (preferredLanguage) {
        const langMatch = matches.find((m) => m.language === preferredLanguage);
        if (langMatch) return langMatch;
      }
      return matches[0];
    }
  }

  return null;
}

const RARITY_WORD_MAP: Array<[RegExp, UnionArenaBaseRarity]> = [
  [/\bPCSR\b/i, 'PcSR'],
  [/\bPCR\b/i, 'PcR'],
  [/\bPCC\b/i, 'PcC'],
  [/\bACTION\s*POINT\b|\bAP\b/i, 'AP'],
  [/\bUNION\s*RARE\b|\bUR\b/i, 'UR'],
  [/\bSUPER\s*RARE\b|\bSR\b/i, 'SR'],
  [/\bSPECIAL\b|\bSP\b/i, 'SP'],
  [/\bUNCOMMON\b|\bU\b/i, 'U'],
  [/\bCOMMON\b|\bC\b/i, 'C'],
  [/\bRARE\b|\bR\b/i, 'R'],
];

/**
 * Normalizes Union Arena rarity (`C`, `U`, `R`, `SR`, `UR`, `SP`, `AP`, `PcC`, `PcR`, `PcSR`)
 * and extracts `parallel_stars` (`0 | 1 | 2 | 3`) separately from base rarity.
 */
export function normalizeUnionArenaRarity(
  rawRarity: string | null | undefined,
  productName?: string | null,
): UnionArenaNormalizedRarity {
  const combined = `${rawRarity ?? ''} ${productName ?? ''}`.trim();
  if (!combined) {
    return {baseRarity: null, parallelStars: 0, canonicalRarity: null};
  }

  // Count stars from '*' or '★'
  let parallelStars: UnionArenaParallelStars = 0;
  const starRun = combined.match(/([*★]{1,3})/);
  if (starRun) {
    const count = Math.min(3, starRun[1].length);
    parallelStars = count as UnionArenaParallelStars;
  } else if (/\bparallel\b|\balt(?:ernate)?\s*art\b/i.test(combined)) {
    parallelStars = 1;
  }

  // Match base rarity from rawRarity first, then combined
  let baseRarity: UnionArenaBaseRarity | null = null;
  const raritySource = (rawRarity ?? '').trim();
  for (const [pattern, canonical] of RARITY_WORD_MAP) {
    if (raritySource && pattern.test(raritySource.replace(/[*★]+/g, ' '))) {
      baseRarity = canonical;
      break;
    }
  }
  if (!baseRarity) {
    for (const [pattern, canonical] of RARITY_WORD_MAP) {
      if (pattern.test(combined.replace(/[*★]+/g, ' '))) {
        baseRarity = canonical;
        break;
      }
    }
  }

  const starsSuffix = parallelStars > 0 ? '*'.repeat(parallelStars) : '';
  const canonicalRarity = baseRarity ? `${baseRarity}${starsSuffix}` : null;

  return {
    baseRarity,
    parallelStars,
    canonicalRarity,
  };
}

export interface NarutoSetEntry {
  set_code: string;
  set_name: string;
  era: string;
}

export interface NarutoSetLookupResult extends NarutoSetEntry {
  normalizedCardCode: string;
}

export interface NarutoReferenceCandidate {
  filename: string;
  rarityLabel: string;
  variantCue: string;
  visualCue: string;
}

export type NarutoReferenceHints =
  | {
      rarity?: string | null;
      finish?: string | null;
      edition?: string | null;
    }
  | string
  | string[]
  | null
  | undefined;

export const NARUTO_SETS: NarutoSetEntry[] = [
  {set_code: 'ANB', set_name: 'A New Beginning (Series 1)', era: 'Bandai Classic'},
  {set_code: 'COS', set_name: 'Coils of the Snake (Series 2)', era: 'Bandai Classic'},
  {set_code: 'COTS', set_name: 'Curse of the Sand (Series 3)', era: 'Bandai Classic'},
  {set_code: 'ER', set_name: 'Eternal Rivalry (Series 4)', era: 'Bandai Classic'},
  {set_code: 'PTH', set_name: 'Path to Hokage (Series 5)', era: 'Bandai Classic'},
  {set_code: 'LOTL', set_name: 'Lineage of the Legends (Series 6)', era: 'Bandai Classic'},
  {set_code: 'TOTGS', set_name: 'Tales of the Gallant Sage (Series 7)', era: 'Bandai Classic'},
  {set_code: 'FOTF', set_name: 'Fangs of the Four (Series 8)', era: 'Bandai Classic'},
  {set_code: 'WOF', set_name: 'Will of Fire (Series 9)', era: 'Bandai Shippuden'},
  {set_code: 'SA', set_name: 'Shadow Assassins (Series 10)', era: 'Bandai Shippuden'},
  {set_code: 'BOS', set_name: 'Breaking of the Seal (Series 11)', era: 'Bandai Shippuden'},
  {set_code: 'AOTN', set_name: 'Advent of the Nine-Tails (Series 12)', era: 'Bandai Shippuden'},
  {set_code: 'KOP', set_name: 'Kage of the Past (Series 13)', era: 'Bandai Shippuden'},
  {set_code: 'TP', set_name: 'Tournament Pack', era: 'Promo / Organized Play'},
  {set_code: 'PR', set_name: 'Promotional Cards', era: 'Promo / Organized Play'},
  {set_code: 'ST', set_name: 'Starter Deck', era: 'Starter'},
  {set_code: 'S01', set_name: 'Series 1: A New Beginning', era: 'Bandai Classic'},
  {set_code: 'S02', set_name: 'Series 2: Coils of the Snake', era: 'Bandai Classic'},
  {set_code: 'S03', set_name: 'Series 3: Curse of the Sand', era: 'Bandai Classic'},
  {set_code: 'S04', set_name: 'Series 4: Eternal Rivalry', era: 'Bandai Classic'},
  {set_code: 'S05', set_name: 'Series 5: Path to Hokage', era: 'Bandai Classic'},
  {set_code: 'S06', set_name: 'Series 6: Lineage of the Legends', era: 'Bandai Classic'},
  {set_code: 'S07', set_name: 'Series 7: Tales of the Gallant Sage', era: 'Bandai Classic'},
  {set_code: 'S08', set_name: 'Series 8: Fangs of the Four', era: 'Bandai Classic'},
  {set_code: 'S09', set_name: 'Series 9: Will of Fire', era: 'Bandai Shippuden'},
  {set_code: 'S10', set_name: 'Series 10: Shadow Assassins', era: 'Bandai Shippuden'},
  {set_code: 'S11', set_name: 'Series 11: Breaking of the Seal', era: 'Bandai Shippuden'},
  {set_code: 'S12', set_name: 'Series 12: Advent of the Nine-Tails', era: 'Bandai Shippuden'},
  {set_code: 'S13', set_name: 'Series 13: Kage of the Past', era: 'Bandai Shippuden'},
];

export function isNarutoGame(game: string | null | undefined): boolean {
  return (game ?? '').toLowerCase().includes('naruto');
}

/**
 * Normalizes common OCR lookalike swaps (O/0, I/1/l, S/5, B/8) into a canonical skeleton
 * so prefixes like "C05", "501", "B0S", or "A0TN" resolve accurately.
 */
export function toNarutoOcrSkeleton(raw: string): string {
  return raw
    .trim()
    .replace(/l/g, 'I')
    .toUpperCase()
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
    .replace(/5/g, 'S')
    .replace(/8/g, 'B');
}

const NARUTO_SETS_BY_CODE = new Map<string, NarutoSetEntry>(
  NARUTO_SETS.map((entry) => [entry.set_code.toUpperCase(), entry]),
);

const NARUTO_OCR_SKELETON_INDEX = (() => {
  const index = new Map<string, NarutoSetEntry[]>();
  for (const entry of NARUTO_SETS) {
    const skel = toNarutoOcrSkeleton(entry.set_code);
    const list = index.get(skel);
    if (list) {
      list.push(entry);
    } else {
      index.set(skel, [entry]);
    }
  }
  return index;
})();

function extractCandidatePrefixes(rawCode: string): string[] {
  const cleaned = rawCode
    .trim()
    .replace(/[—–_]/g, '-')
    .replace(/\s+/g, ' ');
  if (!cleaned) return [];

  const candidates: string[] = [cleaned];

  const firstSegment = cleaned.split(/[\s-]+/)[0]?.trim() ?? '';
  if (firstSegment && !candidates.includes(firstSegment)) {
    candidates.push(firstSegment);
  }

  // Handle Naruto card IDs like "N-PR001", "N-TP04", "J-ST01"
  const typePrefixedMatch = cleaned.match(/^[NJMCnjmc]-([A-Za-z0-9]{2,5}?)(?:-?\d+.*)?$/);
  if (typePrefixedMatch?.[1] && !candidates.includes(typePrefixedMatch[1])) {
    candidates.push(typePrefixedMatch[1]);
  }

  // Handle concatenated codes like "COS012" or "S01001"
  const alphaNumPrefix = cleaned.match(/^([A-Za-z0-9]{2,5})[- ]?\d{2,}/);
  if (alphaNumPrefix?.[1] && !candidates.includes(alphaNumPrefix[1])) {
    candidates.push(alphaNumPrefix[1]);
  }

  return candidates;
}

/**
 * Resolves a Naruto CCG set from a card code, set code, or set name using local data only.
 * Applies OCR lookalike normalization (O/0, I/1/l, S/5, B/8) and returns null gracefully
 * when a prefix is not yet indexed.
 */
export function findNarutoSetByCode(
  cardCode: string | null | undefined,
): NarutoSetLookupResult | null {
  const raw = (cardCode ?? '').trim();
  if (!raw) return null;

  const prefixes = extractCandidatePrefixes(raw);

  // 1. Exact code match
  for (const prefix of prefixes) {
    const exact = NARUTO_SETS_BY_CODE.get(prefix.toUpperCase());
    if (exact) {
      return {
        ...exact,
        normalizedCardCode: raw.toUpperCase(),
      };
    }
  }

  // 2. OCR lookalike skeleton match
  for (const prefix of prefixes) {
    const skel = toNarutoOcrSkeleton(prefix);
    const matches = NARUTO_OCR_SKELETON_INDEX.get(skel);
    if (matches && matches.length > 0) {
      const matched = matches[0];
      return {
        ...matched,
        normalizedCardCode: raw.toUpperCase(),
      };
    }
  }

  // 3. Local set name match
  const lower = raw.toLowerCase();
  const byName = NARUTO_SETS.find(
    (entry) =>
      entry.set_name.toLowerCase() === lower ||
      (lower.length >= 4 && entry.set_name.toLowerCase().includes(lower)),
  );
  if (byName) {
    return {
      ...byName,
      normalizedCardCode: raw.toUpperCase(),
    };
  }

  return null;
}

/**
 * Returns true only when Naruto rarity or foil/gold-stamp treatment is uncertain.
 */
export function shouldAttachNarutoPass2References(params: {
  confidence?: number | null;
  rarity?: string | null;
  finish?: string | null;
  needsFinishReview?: boolean | null;
  sanityCheckReason?: string | null;
}): boolean {
  const rarityClean = (params.rarity ?? '').trim().toLowerCase();
  const finishClean = (params.finish ?? '').trim().toLowerCase();
  const rarityUncertain = !rarityClean || rarityClean === 'unknown';
  const finishUncertain =
    Boolean(params.needsFinishReview) || !finishClean || finishClean === 'unknown';
  const lowConfidence = typeof params.confidence === 'number' && params.confidence < 0.85;
  const reasonMentionsTreatment = Boolean(
    params.sanityCheckReason &&
      /(rarity|foil|holo|gold|stamp|edition|promo|super\s*rare)/i.test(params.sanityCheckReason),
  );

  return rarityUncertain || finishUncertain || lowConfidence || reasonMentionsTreatment;
}

/**
 * Formats a concise rarity/foil pill for Naruto CCG rows in Inventory and Scanning Station tables.
 */
export function formatNarutoRarityFoilPill(params: {
  rarity?: string | null;
  finish?: string | null;
  hintText?: string | null;
}): string | null {
  const rarityRaw = (params.rarity ?? '').trim();
  const finishRaw = (params.finish ?? '').trim().toLowerCase();
  const hints = (params.hintText ?? '').toLowerCase();

  const parts: string[] = [];
  if (rarityRaw && rarityRaw.toLowerCase() !== 'unknown') {
    parts.push(rarityRaw);
  }

  if (hints.includes('gold') && hints.includes('stamp')) {
    parts.push('Gold Stamp');
  } else if (finishRaw === 'holo' || finishRaw === 'foil') {
    parts.push('Foil');
  } else if (finishRaw === 'textured_holo' || finishRaw === 'gold_foil') {
    parts.push('Gold/Foil');
  } else if (hints.includes('1st edition')) {
    parts.push('1st Ed');
  } else if (hints.includes('promo')) {
    parts.push('Promo');
  }

  if (parts.length === 0) return null;
  return parts.join(' · ');
}

function normalizeHintTokens(hints: NarutoReferenceHints): string[] {
  if (!hints) return [];
  if (typeof hints === 'string') {
    return hints
      .toLowerCase()
      .split(/[\s,/|]+/)
      .filter((t) => t.length >= 2);
  }
  if (Array.isArray(hints)) {
    return hints
      .join(' ')
      .toLowerCase()
      .split(/[\s,/|]+/)
      .filter((t) => t.length >= 2);
  }
  return [hints.rarity ?? '', hints.finish ?? '', hints.edition ?? '']
    .join(' ')
    .toLowerCase()
    .split(/[\s,/|]+/)
    .filter((t) => t.length >= 2);
}

/**
 * Server-only helper returning only existing PNG reference crops on disk (max 5).
 */
export async function getNarutoReferenceCandidates(
  hints?: NarutoReferenceHints,
  limit = 5,
  referencesDir?: string,
): Promise<NarutoReferenceCandidate[]> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return [];
  }
  const cap = Math.max(1, Math.min(5, limit));
  try {
    const fsMod = await import('node:fs/promises');
    const pathMod = await import('node:path');
    const baseDir =
      referencesDir ?? pathMod.join(process.cwd(), 'public', 'assets', 'naruto-references');
    const indexPath = pathMod.join(baseDir, 'references_index.csv');
    const csvRaw = await fsMod.readFile(indexPath, 'utf8');
    const lines = csvRaw
      .split(/\r?\n/)
      .slice(1)
      .filter((l) => l.trim().length > 0);

    const existing: NarutoReferenceCandidate[] = [];
    for (const line of lines) {
      const [filename = '', rarityLabel = '', variantCue = '', visualCue = ''] = line
        .split(',')
        .map((s) => s.trim());
      if (!filename || !filename.toLowerCase().endsWith('.png')) continue;
      const imgPath = pathMod.join(baseDir, 'references', pathMod.basename(filename));
      try {
        const stat = await fsMod.stat(imgPath);
        if (!stat.isFile() || stat.size === 0) continue;
      } catch {
        continue;
      }
      existing.push({filename, rarityLabel, variantCue, visualCue});
    }

    const hintTokens = normalizeHintTokens(hints);
    if (hintTokens.length > 0 && existing.length > 1) {
      existing.sort((a, b) => {
        const aHay = `${a.rarityLabel} ${a.variantCue} ${a.visualCue}`.toLowerCase();
        const bHay = `${b.rarityLabel} ${b.variantCue} ${b.visualCue}`.toLowerCase();
        const aScore = hintTokens.reduce((acc, tok) => acc + (aHay.includes(tok) ? 1 : 0), 0);
        const bScore = hintTokens.reduce((acc, tok) => acc + (bHay.includes(tok) ? 1 : 0), 0);
        return bScore - aScore;
      });
    }

    return existing.slice(0, cap);
  } catch {
    return [];
  }
}

/**
 * Server-only helper to read a local Naruto rarity/foil reference PNG as base64.
 * Logs a warning and returns null on read errors.
 */
export async function loadNarutoReferenceBase64(
  filename: string,
  referencesDir?: string,
): Promise<{mimeType: string; base64Data: string} | null> {
  if (!filename || typeof process === 'undefined' || !process.versions?.node) {
    return null;
  }
  let resolvedPath = filename;
  try {
    const fsMod = await import('node:fs/promises');
    const pathMod = await import('node:path');
    const safeName = pathMod.basename(filename);
    const baseDir =
      referencesDir ?? pathMod.join(process.cwd(), 'public', 'assets', 'naruto-references');
    resolvedPath = pathMod.join(baseDir, 'references', safeName);
    const buf = await fsMod.readFile(resolvedPath);
    if (!buf || buf.byteLength === 0) return null;
    return {
      mimeType: 'image/png',
      base64Data: buf.toString('base64'),
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code ?? 'UNKNOWN';
    console.warn(
      '[DeckLedger:NarutoReference] Failed to read reference PNG from disk; continuing without reference',
      {
        filename,
        filePath: resolvedPath,
        code,
      },
    );
    return null;
  }
}

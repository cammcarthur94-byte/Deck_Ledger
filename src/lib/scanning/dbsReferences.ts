export interface DbsSetEntry {
  set_code: string;
  set_name: string;
  era: 'Masters' | 'Fusion World' | string;
}

export interface DbsSetLookupResult extends DbsSetEntry {
  normalizedCardCode: string;
  cardNumber: string | null;
}

export interface DbsReferenceEntry {
  filename: string;
  rarityLabel: string;
  variantCue: string;
  visualCue: string;
  referenceUrl: string;
}

export function isDbsGame(game: string | null | undefined): boolean {
  const g = (game ?? '').trim().toLowerCase();
  return g.includes('dragon ball') || g === 'dbs' || g.startsWith('dbs ');
}

export const DBS_SETS_MAP: Record<string, DbsSetEntry> = {
  BT1: {set_code: 'BT1', set_name: 'Galactic Battle', era: 'Masters'},
  BT2: {set_code: 'BT2', set_name: 'Union Force', era: 'Masters'},
  BT3: {set_code: 'BT3', set_name: 'Cross Worlds', era: 'Masters'},
  BT4: {set_code: 'BT4', set_name: 'Colossal Warfare', era: 'Masters'},
  BT5: {set_code: 'BT5', set_name: 'Miraculous Revival', era: 'Masters'},
  BT6: {set_code: 'BT6', set_name: 'Destroyer Kings', era: 'Masters'},
  BT7: {set_code: 'BT7', set_name: 'Assault of the Saiyans', era: 'Masters'},
  BT8: {set_code: 'BT8', set_name: 'Malicious Machinations', era: 'Masters'},
  BT9: {set_code: 'BT9', set_name: 'Universal Onslaught', era: 'Masters'},
  BT10: {set_code: 'BT10', set_name: 'Rise of the Unison Warrior', era: 'Masters'},
  BT11: {set_code: 'BT11', set_name: 'Vermilion Bloodline', era: 'Masters'},
  BT12: {set_code: 'BT12', set_name: 'Vicious Rejuvenation', era: 'Masters'},
  BT13: {set_code: 'BT13', set_name: 'Supreme Rivalry', era: 'Masters'},
  BT14: {set_code: 'BT14', set_name: 'Cross Spirits', era: 'Masters'},
  BT15: {set_code: 'BT15', set_name: 'Saiyan Showdown', era: 'Masters'},
  BT16: {set_code: 'BT16', set_name: 'Realm of the Gods', era: 'Masters'},
  BT17: {set_code: 'BT17', set_name: 'Ultimate Squad', era: 'Masters'},
  BT18: {set_code: 'BT18', set_name: 'Dawn of the Z-Legends', era: 'Masters'},
  BT19: {set_code: 'BT19', set_name: "Fighter's Ambition", era: 'Masters'},
  BT20: {set_code: 'BT20', set_name: 'Power Absorbed', era: 'Masters'},
  BT21: {set_code: 'BT21', set_name: 'Wild Resurgence', era: 'Masters'},
  BT22: {set_code: 'BT22', set_name: 'Critical Blow', era: 'Masters'},
  BT23: {set_code: 'BT23', set_name: 'Perfect Combination', era: 'Masters'},
  BT24: {set_code: 'BT24', set_name: 'Beyond Generations', era: 'Masters'},
  BT25: {set_code: 'BT25', set_name: 'Legend of the Dragon Balls', era: 'Masters'},
  FB01: {set_code: 'FB01', set_name: 'Awakened Pulse', era: 'Fusion World'},
  FB02: {set_code: 'FB02', set_name: 'Blazing Aura', era: 'Fusion World'},
  FB03: {set_code: 'FB03', set_name: 'Raging Roar', era: 'Fusion World'},
  FB04: {set_code: 'FB04', set_name: 'Ultra Limit', era: 'Fusion World'},
  FB05: {set_code: 'FB05', set_name: 'New Adventure', era: 'Fusion World'},
  SD: {set_code: 'SD', set_name: 'Masters Starter Deck Series', era: 'Masters'},
  FS: {set_code: 'FS', set_name: 'Fusion World Starter Deck Series', era: 'Fusion World'},
  FS01: {set_code: 'FS01', set_name: 'Starter Deck: Son Goku', era: 'Fusion World'},
  FS02: {set_code: 'FS02', set_name: 'Starter Deck: Vegeta', era: 'Fusion World'},
  FS03: {set_code: 'FS03', set_name: 'Starter Deck: Broly', era: 'Fusion World'},
  FS04: {set_code: 'FS04', set_name: 'Starter Deck: Frieza', era: 'Fusion World'},
  FS05: {set_code: 'FS05', set_name: 'Starter Deck: Bardock', era: 'Fusion World'},
};

const DEFAULT_DBS_REFERENCE_ROWS: Array<{
  filename: string;
  rarityLabel: string;
  variantCue: string;
  visualCue: string;
}> = [
  {
    filename: 'standard.png',
    rarityLabel: 'Standard',
    variantCue: 'Standard Frame & Rarity Code',
    visualCue:
      'Standard framed artwork with regular C/UC/R/SR rarity code and no alternate-art star or ★ suffix',
  },
  {
    filename: 'alternate_art.png',
    rarityLabel: 'Alternate Art',
    variantCue: 'Alt-Art Full-Bleed + ★ / AA Cue',
    visualCue:
      'Full-bleed or borderless alternate illustration with ★ star icon beside rarity code or AA/Alt-Art stamp',
  },
  {
    filename: 'spr.png',
    rarityLabel: 'SPR',
    variantCue: 'Special Rare (SPR) Gold Foil & Stamp',
    visualCue:
      'SPR rarity code with gold-stamped borders, textured foil finish, and character signature/foil accents',
  },
  {
    filename: 'scr.png',
    rarityLabel: 'SCR',
    variantCue: 'Secret Rare (SCR) Full-Art Textured Holo',
    visualCue:
      'SCR rarity code with dense textured rainbow/gold foil across the entire card and dramatic full-art framing',
  },
  {
    filename: 'foil_parallel.png',
    rarityLabel: 'Foil / Parallel',
    variantCue: 'Parallel Foil Sheen / Box Topper',
    visualCue:
      'Parallel holo foil pattern or Box Topper stamp distinguishing parallel/foil printings from non-foil standard cards',
  },
];

function normalizeDigitRun(raw: string): string {
  return raw
    .replace(/l/g, '1')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[I1]/g, '1')
    .replace(/S/g, '5')
    .replace(/B/g, '8');
}

function normalizeDbsPrefix(rawPrefix: string): string {
  const upper = rawPrefix.replace(/l/g, '1').trim().toUpperCase();
  if (!upper) return '';

  // Match Masters BT (8T -> BT), Fusion World FB (F8 -> FB), FS (F5 -> FS), SD (5D -> SD)
  const btMatch = upper.match(/^[B8]T([A-Z0-9]*)$/);
  if (btMatch) {
    const digits = normalizeDigitRun(btMatch[1]);
    // Strip leading zero for BT01..BT09 so it maps cleanly to BT1..BT9
    const num = digits.replace(/^0+(\d)/, '$1');
    return `BT${num}`;
  }

  const fbMatch = upper.match(/^F[B8]([A-Z0-9]*)$/);
  if (fbMatch) {
    const digits = normalizeDigitRun(fbMatch[1]);
    if (digits.length === 1) return `FB0${digits}`;
    return `FB${digits}`;
  }

  const fsMatch = upper.match(/^F[S5]([A-Z0-9]*)$/);
  if (fsMatch) {
    const digits = normalizeDigitRun(fsMatch[1]);
    if (!digits) return 'FS';
    if (digits.length === 1) return `FS0${digits}`;
    return `FS${digits}`;
  }

  const sdMatch = upper.match(/^[S5]D([A-Z0-9]*)$/);
  if (sdMatch) {
    const digits = normalizeDigitRun(sdMatch[1]);
    return digits ? `SD${digits}` : 'SD';
  }

  return upper;
}

/**
 * Normalizes a Dragon Ball Super card code (e.g. "BTI-001" -> "BT1-001", "FBO1-OO1" -> "FB01-001").
 */
export function normalizeDbsCardCode(rawCode: string | null | undefined): string {
  const cleaned = (rawCode ?? '')
    .replace(/l/g, '1')
    .trim()
    .toUpperCase()
    .replace(/[—–_]/g, '-')
    .replace(/\s+/g, '');
  if (!cleaned) return '';

  const dashIdx = cleaned.indexOf('-');
  if (dashIdx === -1) {
    return normalizeDbsPrefix(cleaned);
  }

  const rawPrefix = cleaned.slice(0, dashIdx);
  const rawSuffix = cleaned.slice(dashIdx + 1);
  const normPrefix = normalizeDbsPrefix(rawPrefix);

  const suffixMatch = rawSuffix.match(/^([A-Z0-9]+)(.*)$/);
  const normSuffix = suffixMatch
    ? `${normalizeDigitRun(suffixMatch[1])}${suffixMatch[2]}`
    : normalizeDigitRun(rawSuffix);

  return `${normPrefix}-${normSuffix}`;
}

/**
 * Resolves a Dragon Ball Super set locally from a card code (e.g. "BT1-001", "FB01-001", "SD1-001", "FS01-001")
 * or bare set prefix ("BT1", "FB01", "SD", "FS").
 * Applies OCR lookalike normalization (O/0, I/1/l, S/5, B/8).
 */
export function findDbsSetByCode(
  cardCode: string | null | undefined,
): DbsSetLookupResult | null {
  const normalized = normalizeDbsCardCode(cardCode);
  if (!normalized) return null;

  const dashIdx = normalized.indexOf('-');
  const prefix = dashIdx === -1 ? normalized : normalized.slice(0, dashIdx);
  const cardNumber = dashIdx === -1 ? null : normalized.slice(dashIdx + 1) || null;

  let entry = DBS_SETS_MAP[prefix];
  if (!entry && prefix.startsWith('SD')) {
    entry = DBS_SETS_MAP.SD;
  } else if (!entry && prefix.startsWith('FS')) {
    entry = DBS_SETS_MAP.FS;
  }

  if (!entry) return null;
  return {
    ...entry,
    normalizedCardCode: normalized,
    cardNumber,
  };
}

/**
 * Formats a concise rarity / parallel pill for Dragon Ball Super cards in Inventory & Scanning Station tables.
 */
export function formatDbsRarityPill(params: {
  rarity?: string | null;
  finish?: string | null;
  hintText?: string | null;
}): string | null {
  const rarityRaw = (params.rarity ?? '').trim();
  const finishRaw = (params.finish ?? '').trim().toLowerCase();
  const hintRaw = (params.hintText ?? '').trim();
  const combined = `${rarityRaw} ${finishRaw} ${hintRaw}`.toLowerCase();

  const isAltArt =
    /\b(alt[- ]?art|alternate art|aa)\b|★|\*/i.test(combined) ||
    combined.includes('parallel');
  const isBoxTopper = /\bbox[- ]?topper\b/i.test(combined);
  const isFoil =
    finishRaw === 'foil' ||
    finishRaw === 'holo' ||
    finishRaw === 'parallel' ||
    /\bparallel\b/i.test(combined);

  let shortRarity = '';
  if (/\bscr\b|secret rare/i.test(rarityRaw)) shortRarity = 'SCR';
  else if (/\bspr\b|special rare/i.test(rarityRaw)) shortRarity = 'SPR';
  else if (/\bsr\b|super rare/i.test(rarityRaw)) shortRarity = 'SR';
  else if (/\buc\b|uncommon/i.test(rarityRaw)) shortRarity = 'UC';
  else if (/\bc\b|common/i.test(rarityRaw)) shortRarity = 'C';
  else if (/\br\b|\brare\b/i.test(rarityRaw)) shortRarity = 'R';
  else if (/\bl\b|\bleader\b/i.test(rarityRaw)) shortRarity = 'L';
  else if (/\bpr\b|\bpromo\b/i.test(rarityRaw)) shortRarity = 'PR';
  else if (rarityRaw && rarityRaw.toLowerCase() !== 'unknown') shortRarity = rarityRaw;

  const tags: string[] = [];
  if (isAltArt) tags.push('Alt-Art');
  else if (isFoil && shortRarity !== 'SCR' && shortRarity !== 'SPR') tags.push('Parallel');
  if (isBoxTopper) tags.push('Box Topper');
  if (shortRarity) tags.push(shortRarity);

  if (tags.length === 0) return null;
  return tags.join(' • ');
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

async function readDbsReferenceManifestRows(
  refsDir: string,
): Promise<typeof DEFAULT_DBS_REFERENCE_ROWS> {
  try {
    const fsMod = await import('node:fs/promises');
    const pathMod = await import('node:path');
    const csvPath = pathMod.join(pathMod.dirname(refsDir), 'references_index.csv');
    const raw = await fsMod.readFile(csvPath, 'utf8');
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length <= 1) return DEFAULT_DBS_REFERENCE_ROWS;

    const parsed: typeof DEFAULT_DBS_REFERENCE_ROWS = [];
    for (let i = 1; i < lines.length; i += 1) {
      const cols = parseCsvLine(lines[i]);
      if (cols.length >= 4 && cols[0]) {
        parsed.push({
          filename: cols[0],
          rarityLabel: cols[1],
          variantCue: cols[2],
          visualCue: cols[3],
        });
      }
    }
    return parsed.length > 0 ? parsed : DEFAULT_DBS_REFERENCE_ROWS;
  } catch {
    return DEFAULT_DBS_REFERENCE_ROWS;
  }
}

/**
 * Server-side helper returning only existing DBS reference PNGs on disk (capped at `limit`, max 5).
 * Gracefully returns `[]` when `references/` is empty or missing.
 */
export async function getDbsReferenceCandidates(
  hints?: string[] | null,
  limit = 5,
  referencesDirOverride?: string,
): Promise<DbsReferenceEntry[]> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return [];
  }
  const cap = Math.max(1, Math.min(5, limit));
  const fsMod = await import('node:fs/promises');
  const pathMod = await import('node:path');
  const refsDir =
    referencesDirOverride ??
    pathMod.join(process.cwd(), 'public', 'assets', 'dbs-references', 'references');

  const manifestRows = await readDbsReferenceManifestRows(refsDir);
  const existing: DbsReferenceEntry[] = [];

  for (const row of manifestRows) {
    const safeName = pathMod.basename(row.filename);
    if (!safeName.toLowerCase().endsWith('.png')) continue;
    const fullPath = pathMod.join(refsDir, safeName);
    try {
      const stat = await fsMod.stat(fullPath);
      if (!stat.isFile() || stat.size === 0) continue;
      existing.push({
        filename: safeName,
        rarityLabel: row.rarityLabel,
        variantCue: row.variantCue,
        visualCue: row.visualCue,
        referenceUrl: `/assets/dbs-references/references/${safeName}`,
      });
    } catch {
      // Gracefully skip reference PNGs that haven't been added yet
    }
  }

  if (existing.length === 0) return [];

  const cleanHints = (hints ?? [])
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (cleanHints.length === 0) {
    return existing.slice(0, cap);
  }

  const scored = existing.map((entry, idx) => {
    const hay = `${entry.rarityLabel} ${entry.variantCue} ${entry.visualCue}`.toLowerCase();
    const score = cleanHints.reduce((acc, h) => (hay.includes(h) ? acc + 1 : acc), 0);
    return {entry, score, idx};
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, cap).map((s) => s.entry);
}

/**
 * Server-only helper to read a local DBS reference PNG as base64.
 * Logs a warning on read errors and returns null without throwing.
 */
export async function loadDbsReferenceBase64(
  filename: string,
  referencesDirOverride?: string,
): Promise<{mimeType: string; base64Data: string} | null> {
  if (!filename || typeof process === 'undefined' || !process.versions?.node) {
    return null;
  }
  let resolvedPath = filename;
  try {
    const fsMod = await import('node:fs/promises');
    const pathMod = await import('node:path');
    const safeName = pathMod.basename(filename);
    const refsDir =
      referencesDirOverride ??
      pathMod.join(process.cwd(), 'public', 'assets', 'dbs-references', 'references');
    resolvedPath = pathMod.join(refsDir, safeName);
    const buf = await fsMod.readFile(resolvedPath);
    if (!buf || buf.byteLength === 0) {
      console.warn('[DeckLedger:DbsReference] Reference file is empty; skipping', {
        filename: safeName,
        filePath: resolvedPath,
      });
      return null;
    }
    const lower = safeName.toLowerCase();
    const mimeType =
      lower.endsWith('.jpg') || lower.endsWith('.jpeg')
        ? 'image/jpeg'
        : lower.endsWith('.webp')
          ? 'image/webp'
          : 'image/png';
    return {
      mimeType,
      base64Data: buf.toString('base64'),
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code ?? 'UNKNOWN';
    console.warn(
      '[DeckLedger:DbsReference] Failed to read reference image from disk; continuing without reference',
      {
        filename,
        filePath: resolvedPath,
        code,
      },
    );
    return null;
  }
}

const DBS_UNCERTAIN_PATTERN =
  /\b(alt[- ]?art|alternate|parallel|foil|spr|scr|box[- ]?topper|star|★|tie|ambig|uncertain|low confidence)\b/i;

/**
 * Determines whether Pass 2 should attach local DBS reference crops (only when finish or Alt-Art vs. Standard is uncertain).
 */
export function shouldAttachDbsReferencesInPass2(params: {
  confidence?: number | null;
  rarity?: string | null;
  finish?: string | null;
  needsFinishReview?: boolean | null;
  sanityCheckReason?: string | null;
  candidateRarities?: Array<string | null | undefined>;
  candidateFinishes?: Array<string | null | undefined>;
}): boolean {
  if (params.needsFinishReview) return true;

  const reason = (params.sanityCheckReason ?? '').trim();
  if (reason && DBS_UNCERTAIN_PATTERN.test(reason)) {
    return true;
  }

  const distinctRarities = new Set(
    (params.candidateRarities ?? [])
      .map((r) => (r ?? '').trim().toLowerCase())
      .filter((r) => Boolean(r) && r !== 'unknown'),
  );
  if (distinctRarities.size > 1) return true;

  const distinctFinishes = new Set(
    (params.candidateFinishes ?? [])
      .map((f) => (f ?? '').trim().toLowerCase())
      .filter((f) => Boolean(f) && f !== 'unknown'),
  );
  if (distinctFinishes.size > 1) return true;

  const confidence = typeof params.confidence === 'number' ? params.confidence : 0;
  const rarity = (params.rarity ?? '').trim();
  const finish = (params.finish ?? '').trim().toLowerCase();
  const hasClearRarity = Boolean(rarity) && rarity.toLowerCase() !== 'unknown';
  const hasClearFinish = Boolean(finish) && finish !== 'unknown';

  if (confidence >= 0.9 && hasClearRarity && hasClearFinish) {
    return false;
  }

  return confidence < 0.85 || !hasClearRarity || !hasClearFinish;
}

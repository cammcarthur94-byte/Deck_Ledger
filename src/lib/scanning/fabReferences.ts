import fabSetsData from '@/src/data/fab-sets-map.json';

export interface FabSetEntry {
  set_code: string;
  name: string;
  unique_id: string | null;
}

export interface FabReferenceEntry {
  filename: string;
  label: string;
  cueType: string;
  visualCue: string;
  referenceUrl: string;
}

export const FAB_SETS_MAP = fabSetsData as Record<string, FabSetEntry>;

const DEFAULT_FAB_REFERENCE_ROWS: Array<{
  filename: string;
  label: string;
  cueType: string;
  visualCue: string;
}> = [
  {
    filename: 'cold_foil.png',
    label: 'Cold Foil',
    cueType: 'Foil Finish',
    visualCue:
      'Metallic specular sheen on card frame/borders/weapon/equipment art while text box remains matte',
  },
  {
    filename: 'rainbow_foil.png',
    label: 'Rainbow Foil',
    cueType: 'Foil Finish',
    visualCue: 'Prismatic rainbow sheen across card artwork and/or full card surface',
  },
  {
    filename: 'normal.png',
    label: 'Normal',
    cueType: 'Non-Foil Finish',
    visualCue: 'Matte non-reflective surface with no metallic or rainbow foil sheen',
  },
  {
    filename: 'edition_alpha.png',
    label: 'Alpha',
    cueType: 'Edition Stamp / Dot',
    visualCue: 'Alpha print run marker or WTR Alpha frame/dot indicator beside set code',
  },
  {
    filename: 'edition_1st.png',
    label: '1st Edition',
    cueType: 'Edition Stamp / Dot',
    visualCue: '1st Edition circle/dot or stamp indicator beside bottom-center set+collector code',
  },
  {
    filename: 'edition_unlimited.png',
    label: 'Unlimited',
    cueType: 'Edition Stamp / Dot',
    visualCue: 'Unlimited print run (no 1st Edition / Alpha dot or Unlimited marker beside set code)',
  },
];

/**
 * Normalizes common OCR lookalike swaps (O/0, I/1/l, S/5, B/8) into a canonical skeleton
 * so prefixes like "W7R" or "0UT" / "1HP" resolve accurately.
 */
function toOcrSkeleton(raw: string): string {
  return raw
    .trim()
    .replace(/l/g, 'I')
    .toUpperCase()
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
    .replace(/5/g, 'S')
    .replace(/8/g, 'B');
}

const OCR_SKELETON_INDEX: Map<string, FabSetEntry[]> = (() => {
  const index = new Map<string, FabSetEntry[]>();
  for (const entry of Object.values(FAB_SETS_MAP)) {
    const skel = toOcrSkeleton(entry.set_code);
    const list = index.get(skel);
    if (list) {
      list.push(entry);
    } else {
      index.set(skel, [entry]);
    }
  }
  return index;
})();

function charDistance(a: string, b: string): number {
  const len = Math.max(a.length, b.length);
  let diff = 0;
  for (let i = 0; i < len; i += 1) {
    if (a[i] !== b[i]) diff += 1;
  }
  return diff;
}

/**
 * Extracts the 3-character (or alphanumeric) Flesh and Blood set code from a full card code
 * such as "WTR001", "ARC-042", "1HP001", or a bare set code like "EVR".
 */
export function extractFabSetPrefix(fullCardCode: string | null | undefined): string | null {
  const raw = (fullCardCode ?? '').trim();
  if (!raw) return null;

  const upper = raw.toUpperCase();
  // Exact match on bare set code
  if (FAB_SETS_MAP[upper]) return upper;

  // Hyphenated or space-delimited code (e.g. "WTR-001", "WTR 001")
  const firstSegment = upper.split(/[\s-]+/)[0]?.trim() ?? '';
  if (firstSegment && FAB_SETS_MAP[firstSegment]) return firstSegment;

  // Standard FaB card code: 3-char set prefix + 3+ digits (e.g. WTR001, 1HP001, EVR123)
  const codeMatch = upper.match(/^([A-Z0-9]{3})[- ]?\d{2,}/);
  if (codeMatch) {
    return codeMatch[1];
  }

  // Fallback: leading 3 characters if alphanumeric
  const prefix3 = firstSegment.slice(0, 3);
  return /^[A-Z0-9]{2,4}$/.test(prefix3) ? prefix3 : null;
}

/**
 * Resolves a Flesh and Blood set locally from a full card code (e.g. "WTR001", "EVR120")
 * or bare set code ("ARC"). Applies OCR lookalike normalization (O/0, I/1/l, S/5, B/8)
 * when an exact prefix match is not found.
 */
export function findFabSetByCode(
  fullCardCode: string | null | undefined,
): FabSetEntry | null {
  const raw = (fullCardCode ?? '').trim();
  const prefixUpper = extractFabSetPrefix(raw);
  if (!prefixUpper) return null;

  const exact = FAB_SETS_MAP[prefixUpper];
  if (exact) return exact;

  // Preserve lowercase 'l' from raw input for OCR lookalike normalization (l -> I -> 1)
  const rawPrefix = raw.slice(0, prefixUpper.length);
  const skel = toOcrSkeleton(rawPrefix);
  const candidates = OCR_SKELETON_INDEX.get(skel);
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  return [...candidates].sort(
    (a, b) => charDistance(a.set_code, prefixUpper) - charDistance(b.set_code, prefixUpper),
  )[0];
}

function parseCsvRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

async function readReferenceManifestRows(referencesDir?: string): Promise<
  Array<{
    filename: string;
    label: string;
    cueType: string;
    visualCue: string;
  }>
> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return DEFAULT_FAB_REFERENCE_ROWS;
  }
  try {
    const fsMod = await import('node:fs/promises');
    const pathMod = await import('node:path');
    const csvPath = referencesDir
      ? pathMod.join(pathMod.dirname(referencesDir), 'references_index.csv')
      : pathMod.join(
          process.cwd(),
          'public',
          'assets',
          'fab-references',
          'references_index.csv',
        );
    const raw = await fsMod.readFile(csvPath, 'utf8');
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length <= 1) return DEFAULT_FAB_REFERENCE_ROWS;
    const rows: Array<{
      filename: string;
      label: string;
      cueType: string;
      visualCue: string;
    }> = [];
    for (let i = 1; i < lines.length; i += 1) {
      const [filename, label, cueType, visualCue] = parseCsvRow(lines[i]);
      if (!filename) continue;
      rows.push({
        filename,
        label: label ?? '',
        cueType: cueType ?? '',
        visualCue: visualCue ?? '',
      });
    }
    return rows.length > 0 ? rows : DEFAULT_FAB_REFERENCE_ROWS;
  } catch {
    return DEFAULT_FAB_REFERENCE_ROWS;
  }
}

/**
 * Returns up to `limit` (max 5) Flesh and Blood foil/edition reference entries whose PNG files
 * actually exist on disk under `public/assets/fab-references/references/`.
 * Gracefully skips missing files and returns `[]` when the folder is empty.
 */
export async function getFabReferenceCandidates(
  hints?: string[] | null,
  limit = 5,
  referencesDirOverride?: string,
): Promise<FabReferenceEntry[]> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return [];
  }
  const cap = Math.max(1, Math.min(5, limit));
  const fsMod = await import('node:fs/promises');
  const pathMod = await import('node:path');
  const refsDir =
    referencesDirOverride ??
    pathMod.join(process.cwd(), 'public', 'assets', 'fab-references', 'references');

  const manifestRows = await readReferenceManifestRows(refsDir);
  const existing: FabReferenceEntry[] = [];

  for (const row of manifestRows) {
    const safeName = pathMod.basename(row.filename);
    const fullPath = pathMod.join(refsDir, safeName);
    try {
      const stat = await fsMod.stat(fullPath);
      if (!stat.isFile() || stat.size === 0) continue;
      existing.push({
        filename: safeName,
        label: row.label,
        cueType: row.cueType,
        visualCue: row.visualCue,
        referenceUrl: `/assets/fab-references/references/${safeName}`,
      });
    } catch {
      // Gracefully skip reference PNGs that haven't been added yet
    }
  }

  if (existing.length === 0) return [];

  const normalizedHints = (hints ?? [])
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (normalizedHints.length === 0) {
    return existing.slice(0, cap);
  }

  const scored = existing.map((entry, idx) => {
    const hay = `${entry.label} ${entry.cueType} ${entry.visualCue}`.toLowerCase();
    const score = normalizedHints.reduce((acc, h) => (hay.includes(h) ? acc + 1 : acc), 0);
    return {entry, score, idx};
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, cap).map((s) => s.entry);
}

/**
 * Server-only helper to read a local Flesh and Blood foil/edition reference PNG as base64.
 * Logs a clear warning on failure and never throws.
 */
export async function loadFabReferenceBase64(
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
      pathMod.join(process.cwd(), 'public', 'assets', 'fab-references', 'references');
    resolvedPath = pathMod.join(refsDir, safeName);
    const buf = await fsMod.readFile(resolvedPath);
    if (!buf || buf.byteLength === 0) {
      console.warn('[DeckLedger:FabReference] Reference file is empty; skipping', {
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
      '[DeckLedger:FabReference] Failed to read reference image from disk; continuing without reference',
      {
        filename,
        filePath: resolvedPath,
        code,
      },
    );
    return null;
  }
}

const FAB_FOIL_OR_EDITION_UNCERTAIN_PATTERN =
  /\b(cold\s*foil|rainbow\s*foil|foil|finish|edition|1st|unlimited|alpha|dot|stamp|tie|ambig|uncertain|low confidence)\b/i;

/**
 * Determines whether Pass 2 should attach local Flesh and Blood foil/edition reference crops.
 * Only attaches when Cold Foil vs. Rainbow Foil or edition (1st Ed / Unlimited / Alpha) is uncertain.
 */
export function shouldAttachFabReferencesInPass2(params: {
  confidence?: number | null;
  finish?: string | null;
  needsFinishReview?: boolean | null;
  sanityCheckReason?: string | null;
  diagnosticReason?: string | null;
  candidateFinishes?: Array<string | null | undefined>;
}): boolean {
  if (params.needsFinishReview) {
    return true;
  }

  const finish = (params.finish ?? '').trim().toLowerCase();
  if (!finish || finish === 'unknown') {
    return true;
  }

  const reasonText = `${params.sanityCheckReason ?? ''} ${params.diagnosticReason ?? ''}`.trim();
  if (reasonText && FAB_FOIL_OR_EDITION_UNCERTAIN_PATTERN.test(reasonText)) {
    return true;
  }

  const distinctFinishes = new Set(
    (params.candidateFinishes ?? [])
      .map((f) => (f ?? '').trim().toLowerCase())
      .filter((f) => Boolean(f) && f !== 'unknown'),
  );
  if (distinctFinishes.size > 1) {
    return true;
  }

  const confidence = typeof params.confidence === 'number' ? params.confidence : 0;
  return confidence < 0.85;
}

/**
 * Short-circuit predicate for Pass 2 on Flesh and Blood cards:
 * Returns `true` when Pass 1 has high confidence (>= 0.85) with an exact
 * `setCode + collectorNumber + pitch + finish` match and no finish/edition uncertainty.
 */
export function shouldBypassFabPass2(params: {
  game?: string | null;
  confidence?: number | null;
  setCode?: string | null;
  collectorNumber?: string | null;
  pitch?: string | number | null;
  finish?: string | null;
  needsFinishReview?: boolean | null;
}): boolean {
  const game = (params.game ?? '').trim().toLowerCase();
  if (!game.includes('flesh') && game !== 'fab') {
    return false;
  }
  const confidence = typeof params.confidence === 'number' ? params.confidence : 0;
  if (confidence < 0.85 || params.needsFinishReview) {
    return false;
  }
  const hasSet = Boolean(findFabSetByCode(params.setCode) || (params.setCode ?? '').trim());
  const hasNumber = Boolean((params.collectorNumber ?? '').trim());
  const hasPitch =
    params.pitch !== null &&
    params.pitch !== undefined &&
    String(params.pitch).trim() !== '' &&
    String(params.pitch).trim().toLowerCase() !== 'unknown';
  const finish = (params.finish ?? '').trim().toLowerCase();
  const hasClearFinish = Boolean(finish) && finish !== 'unknown';

  return hasSet && hasNumber && hasPitch && hasClearFinish;
}

export function isFabGame(game: string | null | undefined): boolean {
  const g = (game ?? '').trim().toLowerCase();
  return g === 'fab' || g.includes('flesh');
}

/**
 * Formats a clean pitch / foil / edition pill for Flesh and Blood cards
 * (e.g. "Red • Cold Foil • 1st Ed"). Returns null when no FaB traits are detected.
 */
export function formatFabTraitPill(params: {
  cardName?: string | null;
  finish?: string | null;
  notes?: string | null;
  foilCueDescription?: string | null;
  rarityIndicatorDescription?: string | null;
  setSymbolDescription?: string | null;
}): string | null {
  const combined = [
    params.cardName ?? '',
    params.notes ?? '',
    params.foilCueDescription ?? '',
    params.rarityIndicatorDescription ?? '',
    params.setSymbolDescription ?? '',
  ]
    .join(' ')
    .trim();

  let pitch: string | null = null;
  if (/\b(red|pitch\s*1)\b/i.test(combined)) pitch = 'Red';
  else if (/\b(yellow|pitch\s*2)\b/i.test(combined)) pitch = 'Yellow';
  else if (/\b(blue|pitch\s*3)\b/i.test(combined)) pitch = 'Blue';

  let foil: string | null = null;
  const finishRaw = (params.finish ?? '').trim().toLowerCase();
  if (/\bcold\s*foil\b/i.test(combined)) foil = 'Cold Foil';
  else if (/\brainbow\s*foil\b/i.test(combined)) foil = 'Rainbow Foil';
  else if (finishRaw === 'etched') foil = 'Cold Foil';
  else if (finishRaw === 'holo') foil = 'Rainbow Foil';
  else if (finishRaw === 'normal') foil = 'Normal';

  let edition: string | null = null;
  if (/\balpha\b/i.test(combined)) edition = 'Alpha';
  else if (/\b(1st\s*ed(?:ition)?|first\s*edition)\b/i.test(combined)) edition = '1st Ed';
  else if (/\bunlimited\b/i.test(combined)) edition = 'Unlimited';

  const parts = [pitch, foil, edition].filter((p): p is string => Boolean(p));
  return parts.length > 0 ? parts.join(' • ') : null;
}

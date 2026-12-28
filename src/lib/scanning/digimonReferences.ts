import digimonSetsData from '@/src/data/digimon-sets-map.json';

export interface DigimonSetEntry {
  set_code: string;
  set_name: string;
  card_count: number;
  sample_card_number: string;
}

export interface DigimonReferenceEntry {
  filename: string;
  variantLabel: string;
  cueType: string;
  visualCue: string;
  referenceUrl: string;
}

export function isDigimonGame(game: string | null | undefined): boolean {
  const g = (game ?? '').trim().toLowerCase();
  return g.includes('digimon');
}

export const DIGIMON_SETS_MAP = digimonSetsData as Record<string, DigimonSetEntry>;

const DEFAULT_DIGIMON_REFERENCE_ROWS: Array<{
  filename: string;
  variantLabel: string;
  cueType: string;
  visualCue: string;
}> = [
  {
    filename: 'standard.png',
    variantLabel: 'Standard',
    cueType: 'Base Art & Frame',
    visualCue:
      'Standard non-alternate artwork matching catalog base printing; clean frame without alt-art bleed',
  },
  {
    filename: 'alternate_art.png',
    variantLabel: 'Alternate Art',
    cueType: 'Full / Alt Illustration',
    visualCue:
      'Different artwork from standard printing; often borderless/full-art with parallel star/AA indicator',
  },
  {
    filename: 'box_topper.png',
    variantLabel: 'Box Topper',
    cueType: 'Promo / Box Topper Stamp',
    visualCue:
      'Box Topper / Promotion stamp or special foil treatment distinct from regular booster printing',
  },
  {
    filename: 'foil_textured.png',
    variantLabel: 'Foil / Textured',
    cueType: 'Textured Etched Foil',
    visualCue:
      'Raised/etched textured foil surface or gold/rainbow parallel sheen across card surface',
  },
];

/**
 * Normalizes common OCR lookalike swaps (O/0, I/1/l, S/5, B/8) into a canonical skeleton
 * so prefixes like "8T14", "BTl4", or "5T1" resolve to "BT14" or "ST1".
 */
export function normalizeDigimonOcrSkeleton(raw: string): string {
  return raw
    .trim()
    .replace(/l/g, 'I')
    .toUpperCase()
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
    .replace(/5/g, 'S')
    .replace(/8/g, 'B');
}

const OCR_SKELETON_INDEX: Map<string, DigimonSetEntry[]> = (() => {
  const index = new Map<string, DigimonSetEntry[]>();
  for (const entry of Object.values(DIGIMON_SETS_MAP)) {
    const skel = normalizeDigimonOcrSkeleton(entry.set_code);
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
 * Resolves a Digimon Card Game set locally from a card number (e.g. "BT14-012", "BT4-016", "EX1-001")
 * or bare set prefix ("BT14", "ST1"). Splits on `-` and applies OCR lookalike normalization
 * (O/0, I/1/l, S/5, B/8) when an exact prefix match is not found.
 */
export function findDigimonSetByCode(
  cardNumber: string | null | undefined,
): DigimonSetEntry | null {
  const raw = (cardNumber ?? '').trim();
  if (!raw) return null;

  const prefixRaw = raw.split('-')[0]?.trim() ?? '';
  if (!prefixRaw) return null;

  const upperPrefix = prefixRaw.toUpperCase();
  const exact = DIGIMON_SETS_MAP[upperPrefix];
  if (exact) return exact;

  const skel = normalizeDigimonOcrSkeleton(prefixRaw);
  const candidates = OCR_SKELETON_INDEX.get(skel);
  if (candidates && candidates.length > 0) {
    if (candidates.length === 1) return candidates[0];
    return [...candidates].sort(
      (a, b) => charDistance(a.set_code, upperPrefix) - charDistance(b.set_code, upperPrefix),
    )[0];
  }

  // Fallback for zero-padded prefixes like BT04 -> BT4
  const withoutLeadingZero = upperPrefix.replace(/^([A-Z]+)0+(\d+)$/, '$1$2');
  if (withoutLeadingZero !== upperPrefix && DIGIMON_SETS_MAP[withoutLeadingZero]) {
    return DIGIMON_SETS_MAP[withoutLeadingZero];
  }

  return null;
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
    variantLabel: string;
    cueType: string;
    visualCue: string;
  }>
> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return DEFAULT_DIGIMON_REFERENCE_ROWS;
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
          'digimon-references',
          'references_index.csv',
        );
    const raw = await fsMod.readFile(csvPath, 'utf8');
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length <= 1) return DEFAULT_DIGIMON_REFERENCE_ROWS;
    const rows: Array<{
      filename: string;
      variantLabel: string;
      cueType: string;
      visualCue: string;
    }> = [];
    for (let i = 1; i < lines.length; i += 1) {
      const [filename, variantLabel, cueType, visualCue] = parseCsvRow(lines[i]);
      if (!filename) continue;
      rows.push({
        filename,
        variantLabel: variantLabel ?? '',
        cueType: cueType ?? '',
        visualCue: visualCue ?? '',
      });
    }
    return rows.length > 0 ? rows : DEFAULT_DIGIMON_REFERENCE_ROWS;
  } catch {
    return DEFAULT_DIGIMON_REFERENCE_ROWS;
  }
}

/**
 * Returns up to `limit` (max 5) Digimon variant/alt-art reference entries whose PNG files
 * actually exist on disk under `public/assets/digimon-references/references/`.
 * Gracefully skips missing files and returns `[]` when the folder is empty.
 */
export async function getDigimonReferenceCandidates(
  hints?: string[] | null,
  limit = 5,
  referencesDirOverride?: string,
): Promise<DigimonReferenceEntry[]> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return [];
  }
  const cap = Math.max(1, Math.min(5, limit));
  const fsMod = await import('node:fs/promises');
  const pathMod = await import('node:path');
  const refsDir =
    referencesDirOverride ??
    pathMod.join(process.cwd(), 'public', 'assets', 'digimon-references', 'references');

  const manifestRows = await readReferenceManifestRows(refsDir);
  const existing: DigimonReferenceEntry[] = [];

  for (const row of manifestRows) {
    const safeName = pathMod.basename(row.filename);
    const fullPath = pathMod.join(refsDir, safeName);
    try {
      const stat = await fsMod.stat(fullPath);
      if (!stat.isFile() || stat.size === 0) continue;
      existing.push({
        filename: safeName,
        variantLabel: row.variantLabel,
        cueType: row.cueType,
        visualCue: row.visualCue,
        referenceUrl: `/assets/digimon-references/references/${safeName}`,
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
    const hay = `${entry.variantLabel} ${entry.cueType} ${entry.visualCue}`.toLowerCase();
    const score = normalizedHints.reduce((acc, h) => (hay.includes(h) ? acc + 1 : acc), 0);
    return {entry, score, idx};
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, cap).map((s) => s.entry);
}

/**
 * Server-only helper to read a local Digimon alt-art/finish reference PNG as base64.
 * Logs a clear warning on failure and never throws.
 */
export async function loadDigimonReferenceBase64(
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
      pathMod.join(process.cwd(), 'public', 'assets', 'digimon-references', 'references');
    resolvedPath = pathMod.join(refsDir, safeName);
    const buf = await fsMod.readFile(resolvedPath);
    if (!buf || buf.byteLength === 0) {
      console.warn('[DeckLedger:DigimonReference] Reference file is empty; skipping', {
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
      '[DeckLedger:DigimonReference] Failed to read reference image from disk; continuing without reference',
      {
        filename,
        filePath: resolvedPath,
        code,
      },
    );
    return null;
  }
}

const ALT_ART_UNCERTAIN_PATTERN =
  /\b(alt[- ]?art|alternate|parallel|box[- ]?topper|textured|etched|foil|aa|sp|tie|ambig|uncertain|low confidence|variant)\b/i;

function normalizeVariantBucket(raw: string | null | undefined): string {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s || s === 'unknown') return '';
  if (s.includes('box') && s.includes('topper')) return 'box_topper';
  if (s.includes('alt') || s.includes('parallel') || s === 'aa') return 'alternate_art';
  if (s.includes('textured') || s.includes('etched')) return 'foil_textured';
  if (s.includes('standard') || s.includes('normal') || s.includes('non-foil') || s.includes('regular')) {
    return 'standard';
  }
  return s;
}

/**
 * Determines whether Pass 2 should attach local Digimon reference crops.
 * Only attaches when Alt-Art vs. Standard (or Box Topper / Textured) is uncertain.
 */
export function shouldAttachDigimonReferencesInPass2(params: {
  confidence?: number | null;
  variant?: string | null;
  rarity?: string | null;
  sanityCheckReason?: string | null;
  diagnosticReason?: string | null;
  candidateVariants?: Array<string | null | undefined>;
}): boolean {
  const reasonText = `${params.sanityCheckReason ?? ''} ${params.diagnosticReason ?? ''}`.trim();
  if (reasonText && ALT_ART_UNCERTAIN_PATTERN.test(reasonText)) {
    return true;
  }

  const distinctVariants = new Set(
    (params.candidateVariants ?? [])
      .map((v) => normalizeVariantBucket(v))
      .filter(Boolean),
  );
  if (distinctVariants.size > 1) {
    return true;
  }

  const confidence = typeof params.confidence === 'number' ? params.confidence : 0;
  const hasClearVariant = Boolean(normalizeVariantBucket(params.variant ?? params.rarity));
  if (confidence >= 0.85 && hasClearVariant) {
    return false;
  }

  return true;
}

export interface DigimonPass2CandidateLike {
  cardName: string;
  setCode: string;
  setName: string;
  collectorNumber: string;
  rarity?: string | null;
  finish?: string | null;
}

/**
 * Short-circuits Pass 2 for Digimon when Pass 1 already produced an exact, high-confidence
 * `cardNumber + variant` match against the candidate list without Alt-Art uncertainty.
 */
export function shouldShortCircuitDigimonPass2<T extends DigimonPass2CandidateLike>(params: {
  pass1Confidence?: number | null;
  pass1CardNumber?: string | null;
  pass1Variant?: string | null;
  pass1Rarity?: string | null;
  sanityCheckReason?: string | null;
  diagnosticReason?: string | null;
  candidates: T[];
}): {shortCircuit: boolean; selectedCandidate: T | null; selectedIndex: number | null; reason: string} {
  const confidence = typeof params.pass1Confidence === 'number' ? params.pass1Confidence : 0;
  if (confidence < 0.9) {
    return {shortCircuit: false, selectedCandidate: null, selectedIndex: null, reason: ''};
  }

  const reasonText = `${params.sanityCheckReason ?? ''} ${params.diagnosticReason ?? ''}`.trim();
  if (reasonText && ALT_ART_UNCERTAIN_PATTERN.test(reasonText)) {
    return {shortCircuit: false, selectedCandidate: null, selectedIndex: null, reason: ''};
  }

  const targetNum = (params.pass1CardNumber ?? '').trim().toUpperCase();
  const targetVariant = normalizeVariantBucket(params.pass1Variant ?? params.pass1Rarity);
  if (!targetNum || !targetVariant) {
    return {shortCircuit: false, selectedCandidate: null, selectedIndex: null, reason: ''};
  }

  const matchingIndices: number[] = [];
  params.candidates.forEach((cand, idx) => {
    const candNum = (cand.collectorNumber || cand.setCode || '').trim().toUpperCase();
    const candVariant = normalizeVariantBucket(cand.finish ?? cand.rarity);
    if (candNum === targetNum && candVariant === targetVariant) {
      matchingIndices.push(idx);
    }
  });

  if (matchingIndices.length === 1) {
    const idx = matchingIndices[0];
    return {
      shortCircuit: true,
      selectedCandidate: params.candidates[idx],
      selectedIndex: idx + 1,
      reason: `High-confidence exact Digimon match (${targetNum} • ${targetVariant})`,
    };
  }

  return {shortCircuit: false, selectedCandidate: null, selectedIndex: null, reason: ''};
}

/**
 * Formats a compact rarity / alt-art pill for Digimon rows in Inventory and Scanning Station.
 */
export function formatDigimonRarityAltArtPill(params: {
  rarity?: string | null;
  finish?: string | null;
  hintText?: string | null;
}): string | null {
  const rarity = (params.rarity ?? '').trim();
  const finish = (params.finish ?? '').trim();
  const hint = (params.hintText ?? '').trim();
  const combined = `${rarity} ${finish} ${hint}`.toLowerCase();

  let rarityCode = '';
  if (rarity) {
    if (/^(c|u|r|sr|sec|p)$/i.test(rarity)) {
      rarityCode = rarity.toUpperCase();
    } else if (/secret/i.test(rarity)) {
      rarityCode = 'SEC';
    } else if (/super/i.test(rarity)) {
      rarityCode = 'SR';
    } else if (/rare/i.test(rarity)) {
      rarityCode = 'R';
    } else if (/uncommon/i.test(rarity)) {
      rarityCode = 'U';
    } else if (/common/i.test(rarity)) {
      rarityCode = 'C';
    } else if (/promo/i.test(rarity)) {
      rarityCode = 'P';
    } else {
      rarityCode = rarity;
    }
  }

  let variantLabel = '';
  if (combined.includes('box topper') || combined.includes('box-topper')) {
    variantLabel = 'Box Topper';
  } else if (
    combined.includes('alt-art') ||
    combined.includes('alt art') ||
    combined.includes('alternate art') ||
    combined.includes('parallel')
  ) {
    variantLabel = 'Alt-Art';
  } else if (combined.includes('textured') || combined.includes('etched')) {
    variantLabel = 'Textured Foil';
  }

  if (rarityCode && variantLabel) return `${rarityCode} • ${variantLabel}`;
  return variantLabel || rarityCode || null;
}

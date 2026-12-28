import yugiohSetsData from '@/src/data/yugioh-sets-map.json';

export interface YugiohSetEntry {
  set_code: string;
  set_name: string;
  num_of_cards: number;
  tcg_date: string | null;
}

export interface YugiohReferenceEntry {
  filename: string;
  rarityLabel: string;
  editionOrCue: string;
  visualCue: string;
  referenceUrl: string;
}

export interface YgoprodeckSetCardInfo {
  id: number;
  name: string;
  set_name: string;
  set_code: string;
  set_rarity: string;
  set_rarity_code?: string;
  set_price?: string;
}

export function isYugiohGame(game: string | null | undefined): boolean {
  const g = (game ?? '').trim().toLowerCase();
  return g.includes('yugioh') || g.includes('yu-gi-oh');
}

export const YUGIOH_SETS_MAP = yugiohSetsData as Record<string, YugiohSetEntry>;

const DEFAULT_YUGIOH_REFERENCE_ROWS: Array<{
  filename: string;
  rarityLabel: string;
  editionOrCue: string;
  visualCue: string;
}> = [
  {
    filename: 'super_rare.png',
    rarityLabel: 'Super Rare',
    editionOrCue: 'Foil Art Box',
    visualCue: 'Holo art box only; plain/black or silver name depending on era',
  },
  {
    filename: 'ultra_rare.png',
    rarityLabel: 'Ultra Rare',
    editionOrCue: 'Foil Art Box + Gold Name',
    visualCue: 'Holo art box + metallic gold foil card name',
  },
  {
    filename: 'secret_rare.png',
    rarityLabel: 'Secret Rare',
    editionOrCue: 'Diagonal Sparkle + Rainbow Name',
    visualCue: 'Diagonal sparkle holo art + silver/rainbow foil name',
  },
  {
    filename: 'qcr_starlight_rare.png',
    rarityLabel: 'Quarter Century Secret Rare / Starlight Rare',
    editionOrCue: 'Full-Card Grid Sheen + Stamp',
    visualCue: 'Full-card grid/sparkle sheen across borders and text + 25th stamp check',
  },
  {
    filename: 'ghost_rare.png',
    rarityLabel: 'Ghost Rare',
    editionOrCue: 'Washed-Out 3D Holo Art',
    visualCue: 'Washed-out/silvered 3D holographic art with minimal color saturation',
  },
  {
    filename: 'edition_1st.png',
    rarityLabel: '1st Edition',
    editionOrCue: 'Edition Stamp Placement',
    visualCue: '"1st Edition" text below bottom-left of artwork (or bottom-left corner on newer frames)',
  },
  {
    filename: 'edition_limited.png',
    rarityLabel: 'Limited Edition',
    editionOrCue: 'Edition Stamp Placement',
    visualCue: '"Limited Edition" text below bottom-left of artwork (or bottom-left corner on newer frames)',
  },
  {
    filename: 'edition_unlimited.png',
    rarityLabel: 'Unlimited',
    editionOrCue: 'No Edition Stamp',
    visualCue: 'Blank area where 1st Edition / Limited Edition text would appear',
  },
];

/**
 * Normalizes common OCR lookalike swaps (O/0, I/1/l, S/5, B/8) into a canonical skeleton
 * so prefixes like "L0B" or "5DY" resolve to "LOB" or "SDY".
 */
function toOcrSkeleton(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/0/g, 'O')
    .replace(/[1L]/g, (ch) => (ch === '1' ? 'I' : ch))
    .replace(/5/g, 'S')
    .replace(/8/g, 'B');
}

function toOcrSkeletonCaseAware(raw: string): string {
  return raw
    .trim()
    .replace(/l/g, 'I')
    .toUpperCase()
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
    .replace(/5/g, 'S')
    .replace(/8/g, 'B');
}

const OCR_SKELETON_INDEX: Map<string, YugiohSetEntry[]> = (() => {
  const index = new Map<string, YugiohSetEntry[]>();
  for (const entry of Object.values(YUGIOH_SETS_MAP)) {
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
 * Resolves a Yu-Gi-Oh! set locally from a full card code (e.g. "LOB-EN005", "SDY-046")
 * or bare set prefix ("LOB"). Applies OCR lookalike normalization (O/0, I/1/l, S/5, B/8)
 * when an exact prefix match is not found.
 */
export function findYugiohSetByCode(
  fullCardCode: string | null | undefined,
): YugiohSetEntry | null {
  const raw = (fullCardCode ?? '').trim();
  if (!raw) return null;

  const prefixRaw = raw.split('-')[0]?.trim() ?? '';
  if (!prefixRaw) return null;

  const upperPrefix = prefixRaw.toUpperCase();
  const exact = YUGIOH_SETS_MAP[upperPrefix];
  if (exact) return exact;

  const skel = toOcrSkeletonCaseAware(prefixRaw);
  const candidates = OCR_SKELETON_INDEX.get(skel);
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  return [...candidates].sort(
    (a, b) => charDistance(a.set_code, upperPrefix) - charDistance(b.set_code, upperPrefix),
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
    rarityLabel: string;
    editionOrCue: string;
    visualCue: string;
  }>
> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return DEFAULT_YUGIOH_REFERENCE_ROWS;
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
          'yugioh-references',
          'references_index.csv',
        );
    const raw = await fsMod.readFile(csvPath, 'utf8');
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length <= 1) return DEFAULT_YUGIOH_REFERENCE_ROWS;
    const rows: Array<{
      filename: string;
      rarityLabel: string;
      editionOrCue: string;
      visualCue: string;
    }> = [];
    for (let i = 1; i < lines.length; i += 1) {
      const [filename, rarityLabel, editionOrCue, visualCue] = parseCsvRow(lines[i]);
      if (!filename) continue;
      rows.push({
        filename,
        rarityLabel: rarityLabel ?? '',
        editionOrCue: editionOrCue ?? '',
        visualCue: visualCue ?? '',
      });
    }
    return rows.length > 0 ? rows : DEFAULT_YUGIOH_REFERENCE_ROWS;
  } catch {
    return DEFAULT_YUGIOH_REFERENCE_ROWS;
  }
}

/**
 * Returns up to `limit` (max 5) Yu-Gi-Oh! foil/edition reference entries whose PNG files
 * actually exist on disk under `public/assets/yugioh-references/references/`.
 * Gracefully skips missing files and returns `[]` when the folder is empty.
 */
export async function getYugiohRarityReferenceCandidates(
  hintLabels?: string[] | null,
  limit = 5,
  referencesDirOverride?: string,
): Promise<YugiohReferenceEntry[]> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return [];
  }
  const cap = Math.max(1, Math.min(5, limit));
  const fsMod = await import('node:fs/promises');
  const pathMod = await import('node:path');
  const refsDir =
    referencesDirOverride ??
    pathMod.join(process.cwd(), 'public', 'assets', 'yugioh-references', 'references');

  const manifestRows = await readReferenceManifestRows(refsDir);
  const existing: YugiohReferenceEntry[] = [];

  for (const row of manifestRows) {
    const safeName = pathMod.basename(row.filename);
    const fullPath = pathMod.join(refsDir, safeName);
    try {
      const stat = await fsMod.stat(fullPath);
      if (!stat.isFile() || stat.size === 0) continue;
      existing.push({
        filename: safeName,
        rarityLabel: row.rarityLabel,
        editionOrCue: row.editionOrCue,
        visualCue: row.visualCue,
        referenceUrl: `/assets/yugioh-references/references/${safeName}`,
      });
    } catch {
      // Gracefully skip reference PNGs that haven't been added yet
    }
  }

  if (existing.length === 0) return [];

  const hints = (hintLabels ?? [])
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (hints.length === 0) {
    return existing.slice(0, cap);
  }

  const scored = existing.map((entry, idx) => {
    const hay = `${entry.rarityLabel} ${entry.editionOrCue} ${entry.visualCue}`.toLowerCase();
    const score = hints.reduce((acc, h) => (hay.includes(h) ? acc + 1 : acc), 0);
    return {entry, score, idx};
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, cap).map((s) => s.entry);
}

/**
 * Server-only helper to read a local Yu-Gi-Oh! foil/edition reference PNG as base64.
 * Logs a clear warning on failure and never throws.
 */
export async function loadYugiohReferenceBase64(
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
      pathMod.join(process.cwd(), 'public', 'assets', 'yugioh-references', 'references');
    resolvedPath = pathMod.join(refsDir, safeName);
    const buf = await fsMod.readFile(resolvedPath);
    if (!buf || buf.byteLength === 0) {
      console.warn('[DeckLedger:YugiohReference] Reference file is empty; skipping', {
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
      '[DeckLedger:YugiohReference] Failed to read reference image from disk; continuing without reference',
      {
        filename,
        filePath: resolvedPath,
        code,
      },
    );
    return null;
  }
}

const FOIL_TIE_PATTERN =
  /\b(foil|rarity|super|ultra|secret|ghost|starlight|qcr|quarter century|edition|1st|limited|unlimited|tie|ambig|uncertain|low confidence)\b/i;

/**
 * Determines whether Pass 2 should attach local Yu-Gi-Oh! foil/edition reference crops.
 * Returns `false` when Pass 1 already has high confidence with a clear rarity and no foil/edition tie.
 */
export function shouldAttachYugiohReferencesInPass2(params: {
  confidence?: number | null;
  rarity?: string | null;
  sanityCheckReason?: string | null;
  diagnosticReason?: string | null;
  candidateRarities?: Array<string | null | undefined>;
}): boolean {
  const confidence = typeof params.confidence === 'number' ? params.confidence : 0;
  const rarity = (params.rarity ?? '').trim();
  const hasClearRarity = Boolean(rarity) && rarity.toLowerCase() !== 'unknown';

  const reasonText = `${params.sanityCheckReason ?? ''} ${params.diagnosticReason ?? ''}`.trim();
  if (reasonText && FOIL_TIE_PATTERN.test(reasonText)) {
    return true;
  }

  const distinctRarities = new Set(
    (params.candidateRarities ?? [])
      .map((r) => (r ?? '').trim().toLowerCase())
      .filter((r) => Boolean(r) && r !== 'unknown'),
  );
  if (distinctRarities.size > 1) {
    return true;
  }

  if (confidence >= 0.85 && hasClearRarity) {
    return false;
  }

  return true;
}

const SET_CARD_INFO_CACHE = new Map<
  string,
  {expiresAt: number; value: YgoprodeckSetCardInfo | null}
>();
const SET_CARD_INFO_TTL_MS = 1000 * 60 * 30;
let lastYgoprodeckRequestAt = 0;

/**
 * Cached catalog fallback for a specific Yu-Gi-Oh! printing code (e.g. "LOB-EN005").
 * Paced safely under YGOPRODeck's 20 req/sec rate limit.
 */
export async function fetchYgoprodeckSetCardInfo(
  setCode: string | null | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<YgoprodeckSetCardInfo | null> {
  const code = (setCode ?? '').trim().toUpperCase();
  if (!code || !code.includes('-')) return null;

  const cached = SET_CARD_INFO_CACHE.get(code);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const elapsed = Date.now() - lastYgoprodeckRequestAt;
  if (elapsed < 100) {
    await new Promise((resolve) => setTimeout(resolve, 100 - elapsed));
  }
  lastYgoprodeckRequestAt = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_000);
  try {
    const url = `https://db.ygoprodeck.com/api/v7/cardsetsinfo.php?setcode=${encodeURIComponent(code)}`;
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {Accept: 'application/json', 'User-Agent': 'DeckLedger/1.0'},
    });
    if (!res.ok) {
      SET_CARD_INFO_CACHE.set(code, {expiresAt: Date.now() + 60_000, value: null});
      return null;
    }
    const json = (await res.json()) as Partial<YgoprodeckSetCardInfo> & {error?: string};
    if (!json || json.error || !json.name) {
      SET_CARD_INFO_CACHE.set(code, {expiresAt: Date.now() + 60_000, value: null});
      return null;
    }
    const value: YgoprodeckSetCardInfo = {
      id: Number(json.id ?? 0),
      name: String(json.name),
      set_name: String(json.set_name ?? ''),
      set_code: String(json.set_code ?? code),
      set_rarity: String(json.set_rarity ?? ''),
      set_rarity_code: json.set_rarity_code ? String(json.set_rarity_code) : undefined,
      set_price: json.set_price ? String(json.set_price) : undefined,
    };
    SET_CARD_INFO_CACHE.set(code, {expiresAt: Date.now() + SET_CARD_INFO_TTL_MS, value});
    return value;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const YUGIOH_RARITY_SHORT_LABELS: Array<[RegExp, string]> = [
  [/quarter\s*century\s*secret\s*rare|\bqcr\b/i, 'QCR'],
  [/starlight\s*rare/i, 'Starlight'],
  [/prismatic\s*secret\s*rare/i, 'Prismatic'],
  [/secret\s*rare/i, 'Secret'],
  [/ultimate\s*rare/i, 'Ultimate'],
  [/collector'?s\s*rare/i, 'CR'],
  [/ultra\s*rare/i, 'Ultra'],
  [/super\s*rare/i, 'Super'],
  [/ghost\s*rare/i, 'Ghost'],
  [/gold\s*rare/i, 'Gold'],
  [/starfoil/i, 'Starfoil'],
  [/mosaic\s*rare/i, 'Mosaic'],
  [/shatterfoil/i, 'Shatterfoil'],
  [/^rare$/i, 'Rare'],
  [/^common$/i, 'Common'],
];

/**
 * Formats a crisp Yu-Gi-Oh! rarity/edition pill label (e.g. "1st Ed • Ultra").
 * Returns `null` if neither rarity nor edition is available.
 */
export function formatYugiohRarityEditionPill(params: {
  rarity?: string | null;
  edition?: string | null;
  hintText?: string | null;
}): string | null {
  const rawEdition = (params.edition ?? '').trim();
  const hint = (params.hintText ?? '').trim();
  const combinedEditionSource = `${rawEdition} ${hint}`;

  let editionLabel: string | null = null;
  if (/\b1st\s*(ed(ition)?)?\b/i.test(combinedEditionSource)) {
    editionLabel = '1st Ed';
  } else if (/\blimited\s*(ed(ition)?)?\b/i.test(combinedEditionSource)) {
    editionLabel = 'Limited Ed';
  } else if (/\bunlimited\b/i.test(rawEdition)) {
    editionLabel = 'Unlimited';
  }

  const rawRarity = (params.rarity ?? '').trim();
  let rarityLabel: string | null = null;
  if (rawRarity && rawRarity.toLowerCase() !== 'unknown') {
    const matched = YUGIOH_RARITY_SHORT_LABELS.find(([re]) => re.test(rawRarity));
    rarityLabel = matched ? matched[1] : rawRarity;
  }

  if (editionLabel && rarityLabel) {
    return `${editionLabel} • ${rarityLabel}`;
  }
  return editionLabel ?? rarityLabel ?? null;
}


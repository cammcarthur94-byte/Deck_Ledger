import onepieceSetsMapRaw from '@/src/data/onepiece-sets-map.json';

export interface OnePieceSetEntry {
  set_prefix: string;
  raw_set_id: string;
  set_name: string;
  category: string;
}

export interface OnePieceSetLookupResult extends OnePieceSetEntry {
  normalizedCardCode: string;
  cardNumber: string | null;
}

export interface OnePieceReferenceEntry {
  filename: string;
  rarityLabel: string;
  variantCue: string;
  visualCue: string;
  referenceUrl: string;
}

const ONEPIECE_SETS_MAP = onepieceSetsMapRaw as Record<string, OnePieceSetEntry>;

export const ONEPIECE_REFERENCE_ENTRIES: OnePieceReferenceEntry[] = [
  {
    filename: 'standard_art.png',
    rarityLabel: 'Standard Art',
    variantCue: 'No Star Above Rarity Code',
    visualCue:
      'Standard framed artwork with no star icon above the bottom-right rarity code (C/UC/R/SR/SEC/L)',
    referenceUrl: '/assets/onepiece-references/references/standard_art.png',
  },
  {
    filename: 'parallel_alt_art.png',
    rarityLabel: 'Parallel / Alt-Art',
    variantCue: 'Star Icon Above Rarity Code + Full-Bleed Art',
    visualCue:
      'Small ★ star icon directly above the bottom-right rarity code (OP05+ printings) with alternate full-bleed or textured foil artwork',
    referenceUrl: '/assets/onepiece-references/references/parallel_alt_art.png',
  },
  {
    filename: 'manga_rare.png',
    rarityLabel: 'Manga Rare',
    variantCue: 'Star Icon + Black-and-White Manga Panel Background',
    visualCue:
      'Small ★ star icon above rarity code with monochrome manga comic panels behind the character art and textured gold/foil border',
    referenceUrl: '/assets/onepiece-references/references/manga_rare.png',
  },
  {
    filename: 'sp_special.png',
    rarityLabel: 'SP (Special Card)',
    variantCue: 'SP Rarity Code + Textured Foil Frame',
    visualCue:
      'Bottom-right rarity code reads SP (often with ★ icon) and ornate textured foil background',
    referenceUrl: '/assets/onepiece-references/references/sp_special.png',
  },
  {
    filename: 'star_icon_rarity_cue.png',
    rarityLabel: 'Star Icon Rarity Cue',
    variantCue: '★ Above Bottom-Right Rarity Code',
    visualCue:
      'Close-up of bottom-right corner showing the small ★ star icon printed directly above C/UC/R/SR/SEC/L on Parallel/Alt-Art/Manga printings',
    referenceUrl: '/assets/onepiece-references/references/star_icon_rarity_cue.png',
  },
];

function normalizeDigitRun(raw: string): string {
  return raw
    .replace(/[OQ]/g, '0')
    .replace(/[ILl]/g, '1')
    .replace(/S/g, '5')
    .replace(/B/g, '8');
}

/**
 * Normalizes a One Piece card code (e.g. "OPO5-O42" -> "OP05-042", "ST0l-001" -> "ST01-001").
 */
export function normalizeOnePieceCardCode(rawCode: string | null | undefined): string {
  const cleaned = (rawCode ?? '')
    .trim()
    .toUpperCase()
    .replace(/[—–_]/g, '-')
    .replace(/\s+/g, '');
  if (!cleaned) return '';

  const dashIdx = cleaned.indexOf('-');
  if (dashIdx === -1) {
    // Prefix-only token like "OPO5" or "ST0I"
    const prefixMatch = cleaned.match(/^(OP|ST|EB|PRB|P)([A-Z0-9]*)$/);
    if (!prefixMatch) return cleaned;
    return `${prefixMatch[1]}${normalizeDigitRun(prefixMatch[2])}`;
  }

  const rawPrefix = cleaned.slice(0, dashIdx);
  const rawSuffix = cleaned.slice(dashIdx + 1);

  const prefixMatch = rawPrefix.match(/^(OP|ST|EB|PRB|P)([A-Z0-9]*)$/);
  const normPrefix = prefixMatch
    ? `${prefixMatch[1]}${normalizeDigitRun(prefixMatch[2])}`
    : rawPrefix;

  // Card number part (e.g. "042" or "042_P1" -> normalize leading digits)
  const suffixMatch = rawSuffix.match(/^([A-Z0-9]+)(.*)$/);
  const normSuffix = suffixMatch
    ? `${normalizeDigitRun(suffixMatch[1])}${suffixMatch[2]}`
    : normalizeDigitRun(rawSuffix);

  return `${normPrefix}-${normSuffix}`;
}

/**
 * Splits a One Piece card code on `-` (e.g. `OP05-042`), normalizes common OCR swaps,
 * and resolves the set metadata from `src/data/onepiece-sets-map.json`.
 */
export function findOnePieceSetByCode(
  fullCardCode: string | null | undefined,
): OnePieceSetLookupResult | null {
  const normalized = normalizeOnePieceCardCode(fullCardCode);
  if (!normalized) return null;

  const [prefix, cardNumber] = normalized.split('-');
  if (!prefix) return null;

  const entry = ONEPIECE_SETS_MAP[prefix];
  if (!entry) return null;

  return {
    ...entry,
    normalizedCardCode: normalized,
    cardNumber: cardNumber ?? null,
  };
}

function resolveExistingReferenceFilenames(): Set<string> | null {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as typeof import('node:fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('node:path') as typeof import('node:path');
    const dir = path.join(process.cwd(), 'public', 'assets', 'onepiece-references', 'references');
    if (!fs.existsSync(dir)) return new Set();
    const files = fs.readdirSync(dir);
    return new Set(
      files.filter((f) => f.toLowerCase().endsWith('.png')),
    );
  } catch {
    return new Set();
  }
}

/**
 * Returns up to `limit` (max 5) One Piece Parallel/Alt-Art/Manga Rare reference entries
 * whose PNG files actually exist on disk.
 */
export function getOnePieceReferenceCandidates(
  hints?: {
    rarity?: string | null;
    variant?: string | null;
    cardName?: string | null;
    reason?: string | null;
  },
  limit = 5,
): OnePieceReferenceEntry[] {
  const cap = Math.max(1, Math.min(5, limit));
  const existing = resolveExistingReferenceFilenames();
  const available = existing
    ? ONEPIECE_REFERENCE_ENTRIES.filter((e) => existing.has(e.filename))
    : ONEPIECE_REFERENCE_ENTRIES;

  if (available.length === 0) return [];

  const hintText = [
    hints?.rarity ?? '',
    hints?.variant ?? '',
    hints?.cardName ?? '',
    hints?.reason ?? '',
  ]
    .join(' ')
    .toLowerCase();

  if (!hintText.trim()) {
    return available.slice(0, cap);
  }

  const scored = available.map((entry, idx) => {
    let score = 0;
    const label = entry.rarityLabel.toLowerCase();
    if (hintText.includes('manga') && label.includes('manga')) score += 4;
    if ((hintText.includes('parallel') || hintText.includes('alt')) && label.includes('parallel')) score += 4;
    if (hintText.includes('sp') && label.includes('sp')) score += 4;
    if (hintText.includes('star') && label.includes('star')) score += 3;
    if (hintText.includes('standard') && label.includes('standard')) score += 2;
    return {entry, score, idx};
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, cap).map((s) => s.entry);
}

/**
 * Server-only helper to load a One Piece reference PNG as base64.
 * Logs a warning and returns null on missing files or read errors.
 */
export async function loadOnePieceReferenceBase64(
  filename: string,
): Promise<{mimeType: 'image/png'; base64Data: string} | null> {
  if (typeof window !== 'undefined') {
    console.warn('[DeckLedger:OnePieceRef] loadOnePieceReferenceBase64 is server-only');
    return null;
  }
  const safeName = (filename ?? '').trim().replace(/^.*[\\/]/, '');
  if (!safeName) return null;

  try {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const fullPath = path.join(
      process.cwd(),
      'public',
      'assets',
      'onepiece-references',
      'references',
      safeName,
    );
    const buf = await fs.readFile(fullPath);
    return {
      mimeType: 'image/png',
      base64Data: buf.toString('base64'),
    };
  } catch (err) {
    console.warn('[DeckLedger:OnePieceRef] Failed to read reference PNG:', safeName, err);
    return null;
  }
}

/**
 * Returns true when One Piece Pass 2 needs Parallel/Alt-Art/Manga Rare vs. Standard Art
 * visual disambiguation (and therefore should attach reference crops if present).
 */
export function shouldAttachOnePieceReferencesInPass2(params: {
  rarity?: string | null;
  variant?: string | null;
  sanityCheckReason?: string | null;
  confidence?: number | null;
}): boolean {
  const combined = [
    params.rarity ?? '',
    params.variant ?? '',
    params.sanityCheckReason ?? '',
  ]
    .join(' ')
    .toLowerCase();

  if (
    combined.includes('parallel') ||
    combined.includes('alt') ||
    combined.includes('manga') ||
    combined.includes('sp') ||
    combined.includes('star') ||
    combined.includes('variant') ||
    combined.includes('ambiguous')
  ) {
    return true;
  }
  if (!params.rarity || (typeof params.confidence === 'number' && params.confidence < 0.85)) {
    return true;
  }
  return false;
}

/**
 * Short-circuits One Piece Pass 2 when Pass 1 + catalog verification already have
 * an exact high-confidence `cardCode + variant` match.
 */
export function shouldShortCircuitOnePiecePass2(params: {
  game: string | null | undefined;
  cardCode: string | null | undefined;
  variant?: string | null;
  rarity?: string | null;
  confidence: number;
  catalogMatched: boolean;
  sanityPassed: boolean;
}): boolean {
  if (!(params.game ?? '').toLowerCase().includes('one piece')) {
    return false;
  }
  if (!params.catalogMatched || !params.sanityPassed || params.confidence < 0.88) {
    return false;
  }
  const setMatch = findOnePieceSetByCode(params.cardCode);
  if (!setMatch || !setMatch.cardNumber) {
    return false;
  }
  const hasExplicitVariantOrRarity = Boolean(
    (params.variant ?? '').trim() || (params.rarity ?? '').trim(),
  );
  return hasExplicitVariantOrRarity;
}

export function isOnePieceGame(game: string | null | undefined): boolean {
  const lower = (game ?? '').trim().toLowerCase();
  return lower.includes('one piece') || lower === 'optcg';
}

/**
 * Formats a concise One Piece rarity/variant pill label (e.g. `SR`, `SEC`, `Parallel`, `Manga`, `L`, `SP`).
 */
export function formatOnePieceRarityPill(
  rarity: string | null | undefined,
  variant?: string | null,
): string | null {
  const raw = `${rarity ?? ''} ${variant ?? ''}`.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  if (lower.includes('manga')) return 'Manga';
  if (lower.includes('parallel') || lower.includes('alt art') || lower.includes('alt-art')) {
    return 'Parallel';
  }
  if (/\bsp\b/i.test(raw) || lower.includes('special')) return 'SP';
  if (/\bsec\b/i.test(raw) || lower.includes('secret')) return 'SEC';
  if (/\bsr\b/i.test(raw) || lower.includes('super rare')) return 'SR';
  if (/\buc\b/i.test(raw) || lower.includes('uncommon')) return 'UC';
  if (/\bl\b/i.test(raw) || lower.includes('leader')) return 'L';
  if (/\br\b/i.test(raw) || lower.includes('rare')) return 'R';
  if (/\bc\b/i.test(raw) || lower.includes('common')) return 'C';

  return (rarity ?? '').trim() || null;
}

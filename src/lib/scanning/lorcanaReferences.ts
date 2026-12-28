import lorcanaSetsMap from '@/src/data/lorcana-sets-map.json';

export interface LorcanaSetEntry {
  id: string;
  code: string;
  name: string;
  released_at: string;
  prereleased_at: string;
}

export interface LorcanaReferenceCandidate {
  filename: string;
  rarityLabel: string;
  finishLabel: string;
  visualCue: string;
}

const SETS_MAP = lorcanaSetsMap as {
  byCode: Record<string, LorcanaSetEntry>;
  byName: Record<string, LorcanaSetEntry>;
  sets: LorcanaSetEntry[];
};

function normalizeLorcanaToken(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[—–-]/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Extracts a Lorcana set code/number from strings like:
 * - "123/204 • EN • 5" -> "5"
 * - "Set 5" -> "5"
 * - "5" / "D100" / "Shimmering Skies"
 */
export function findLorcanaSet(
  setCodeOrNumber: string | null | undefined,
): LorcanaSetEntry | null {
  const raw = (setCodeOrNumber ?? '').trim();
  if (!raw) return null;

  // Check bullet-separated collector block (e.g. "123/204 • EN • 5")
  const bulletMatch = raw.match(/(?:•|\|)\s*(?:EN|FR|DE|IT|JA)\s*(?:•|\|)\s*([A-Za-z0-9]+)\s*$/i);
  if (bulletMatch?.[1]) {
    const codeKey = bulletMatch[1].toUpperCase();
    if (SETS_MAP.byCode[codeKey]) {
      return SETS_MAP.byCode[codeKey];
    }
  }

  // Check "Set 5" or trailing set number token
  const setNumMatch = raw.match(/^set\s*#?\s*([A-Za-z0-9]+)$/i);
  if (setNumMatch?.[1]) {
    const codeKey = setNumMatch[1].toUpperCase();
    if (SETS_MAP.byCode[codeKey]) {
      return SETS_MAP.byCode[codeKey];
    }
  }

  const upper = raw.toUpperCase();
  if (SETS_MAP.byCode[upper]) {
    return SETS_MAP.byCode[upper];
  }

  const norm = normalizeLorcanaToken(raw);
  if (norm && SETS_MAP.byName[norm]) {
    return SETS_MAP.byName[norm];
  }

  if (norm) {
    const fuzzy = SETS_MAP.sets.find((s) => {
      const n = normalizeLorcanaToken(s.name);
      return n.includes(norm) || norm.includes(n);
    });
    if (fuzzy) return fuzzy;
  }

  return null;
}

/**
 * Returns true only when Lorcana finish or Enchanted vs. base rarity is uncertain.
 * Short-circuits Pass 2 when setNumber + collectorNumber + finish are already confident.
 */
export function shouldAttachLorcanaPass2References(params: {
  setCode?: string | null;
  collectorNumber?: string | null;
  finish?: string | null;
  rarity?: string | null;
  needsFinishReview?: boolean;
}): boolean {
  const hasSet = Boolean((params.setCode ?? '').trim());
  const hasNum = Boolean((params.collectorNumber ?? '').trim());
  const finishClean = (params.finish ?? '').trim().toLowerCase();
  const finishUncertain =
    Boolean(params.needsFinishReview) || !finishClean || finishClean === 'unknown';
  const rarityUncertain = !(params.rarity ?? '').trim();
  if (hasSet && hasNum && !finishUncertain && !rarityUncertain) {
    return false;
  }
  return true;
}

/**
 * Server-only helper returning only existing PNG reference crops on disk (max 5).
 */
export async function getLorcanaReferenceCandidates(
  hints?: {rarity?: string | null; finish?: string | null},
  limit = 5,
): Promise<LorcanaReferenceCandidate[]> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    return [];
  }
  const cap = Math.max(1, Math.min(5, limit));
  try {
    const fsMod = await import('node:fs/promises');
    const pathMod = await import('node:path');
    const baseDir = pathMod.join(process.cwd(), 'public', 'assets', 'lorcana-references');
    const indexPath = pathMod.join(baseDir, 'references_index.csv');
    const csvRaw = await fsMod.readFile(indexPath, 'utf8');
    const lines = csvRaw.split(/\r?\n/).slice(1).filter((l) => l.trim().length > 0);

    const existing: LorcanaReferenceCandidate[] = [];
    for (const line of lines) {
      const [filename = '', rarityLabel = '', finishLabel = '', visualCue = ''] = line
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
      existing.push({filename, rarityLabel, finishLabel, visualCue});
    }

    if (hints?.rarity || hints?.finish) {
      const hintText = `${hints.rarity ?? ''} ${hints.finish ?? ''}`.toLowerCase();
      existing.sort((a, b) => {
        const aHit =
          a.rarityLabel.toLowerCase().includes(hintText) ||
          a.finishLabel.toLowerCase().includes(hintText)
            ? 1
            : 0;
        const bHit =
          b.rarityLabel.toLowerCase().includes(hintText) ||
          b.finishLabel.toLowerCase().includes(hintText)
            ? 1
            : 0;
        return bHit - aHit;
      });
    }

    return existing.slice(0, cap);
  } catch {
    return [];
  }
}

/**
 * Server-only helper to read a local Lorcana foil/rarity reference PNG as base64.
 */
export async function loadLorcanaReferenceBase64(
  filename: string,
): Promise<{mimeType: string; base64Data: string} | null> {
  if (!filename || typeof process === 'undefined' || !process.versions?.node) {
    return null;
  }
  let resolvedPath = filename;
  try {
    const fsMod = await import('node:fs/promises');
    const pathMod = await import('node:path');
    const safeName = pathMod.basename(filename);
    resolvedPath = pathMod.join(
      process.cwd(),
      'public',
      'assets',
      'lorcana-references',
      'references',
      safeName,
    );
    const buf = await fsMod.readFile(resolvedPath);
    if (!buf || buf.byteLength === 0) return null;
    return {
      mimeType: 'image/png',
      base64Data: buf.toString('base64'),
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code ?? 'UNKNOWN';
    console.warn('[DeckLedger:LorcanaReference] Failed to read reference PNG from disk; continuing without reference', {
      filename,
      filePath: resolvedPath,
      code,
    });
    return null;
  }
}

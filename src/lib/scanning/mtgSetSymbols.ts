import {
  MTG_SET_SYMBOLS,
  type MtgSetSymbolEntry,
} from '@/src/lib/scanning/mtgSetSymbolsData';

export type {MtgSetSymbolEntry};
export {MTG_SET_SYMBOLS};

function normalizeMtgToken(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[—–-]/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Resolves an MTG set symbol by exact `code` first (case-insensitive),
 * then normalized `name` (with optional `releaseYear` tie-breaker).
 */
export function findMtgSetSymbol(
  setCodeOrName: string | null | undefined,
  releaseYear?: number | null,
): MtgSetSymbolEntry | null {
  const raw = (setCodeOrName ?? '').trim();
  if (!raw) return null;

  const upperCode = raw.toUpperCase();
  const byCode = MTG_SET_SYMBOLS.find((e) => e.code === upperCode);
  if (byCode) return byCode;

  const target = normalizeMtgToken(raw);
  if (!target) return null;

  const exactName = MTG_SET_SYMBOLS.filter((e) => normalizeMtgToken(e.name) === target);
  if (exactName.length > 0) {
    if (releaseYear) {
      return exactName.find((e) => e.releaseYear === releaseYear) ?? exactName[0];
    }
    return exactName[0];
  }

  const fuzzy = MTG_SET_SYMBOLS.filter((e) => {
    const n = normalizeMtgToken(e.name);
    return n.includes(target) || target.includes(n);
  });
  if (fuzzy.length > 0) {
    if (releaseYear) {
      return fuzzy.find((e) => e.releaseYear === releaseYear) ?? fuzzy[0];
    }
    return fuzzy[0];
  }

  return null;
}

/**
 * Returns up to `limit` (max 5) pre-M15 / pre-2015 MTG set candidates
 * where bottom-left printed 3-letter set codes were not standard.
 */
export function getPreModernMtgSymbolCandidates(
  year?: number | null,
  limit = 5,
): MtgSetSymbolEntry[] {
  const cap = Math.max(1, Math.min(5, limit));
  const preModern = MTG_SET_SYMBOLS.filter(
    (e) => e.releaseYear !== null && e.releaseYear < 2015,
  );
  if (year && Number.isFinite(year)) {
    const exactYear = preModern.filter((e) => e.releaseYear === year);
    if (exactYear.length > 0) return exactYear.slice(0, cap);
    const nearYear = [...preModern].sort(
      (a, b) =>
        Math.abs((a.releaseYear ?? 0) - year) - Math.abs((b.releaseYear ?? 0) - year),
    );
    return nearYear.slice(0, cap);
  }
  return preModern.slice(0, cap);
}

/**
 * Returns true only when an MTG candidate lacks a clearly read 3-letter bottom-left set code
 * or is a pre-2015 / vintage printing where bottom-left set codes were not standard.
 */
export function shouldAttachMtgSymbolInPass2(params: {
  setCode?: string | null;
  year?: number | null;
  collectorNumber?: string | null;
}): boolean {
  const code = (params.setCode ?? '').trim();
  const hasConfident3LetterCode = /^[A-Za-z0-9]{3,4}$/.test(code);
  const hasCollectorNumber = Boolean((params.collectorNumber ?? '').trim());
  const isPre2015 = typeof params.year === 'number' && params.year < 2015;
  if (!hasConfident3LetterCode || !hasCollectorNumber || isPre2015) {
    return true;
  }
  return false;
}

const MTG_SYMBOL_DATA_CACHE = new Map<
  string,
  {mimeType: 'image/svg+xml' | 'image/png'; base64Data: string; svgText: string} | null
>();

/**
 * Server-only helper to read a local MTG set symbol SVG from disk (and optionally rasterize
 * to PNG if a runtime rasterizer is available). Caches loaded symbols in memory and logs
 * a clear warning on failure.
 */
export async function loadMtgSymbolData(
  filename: string,
): Promise<{mimeType: 'image/svg+xml' | 'image/png'; base64Data: string; svgText: string} | null> {
  if (!filename || typeof process === 'undefined' || !process.versions?.node) {
    return null;
  }
  const safeKey = filename.trim();
  if (MTG_SYMBOL_DATA_CACHE.has(safeKey)) {
    return MTG_SYMBOL_DATA_CACHE.get(safeKey) ?? null;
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
      'mtg-symbols',
      'symbols',
      safeName,
    );
    const svgBuf = await fsMod.readFile(resolvedPath);
    if (!svgBuf || svgBuf.byteLength === 0) {
      MTG_SYMBOL_DATA_CACHE.set(safeKey, null);
      return null;
    }
    const svgText = svgBuf.toString('utf8');
    const result = {
      mimeType: 'image/svg+xml' as const,
      base64Data: svgBuf.toString('base64'),
      svgText,
    };
    MTG_SYMBOL_DATA_CACHE.set(safeKey, result);
    return result;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code ?? 'UNKNOWN';
    console.warn('[DeckLedger:MtgSymbol] Failed to read symbol from disk; continuing without symbol', {
      filename,
      filePath: resolvedPath,
      code,
    });
    return null;
  }
}

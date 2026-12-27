import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import type {CandidatePrinting} from '@/src/lib/scanning/classification';
import {getAllowedFinishes, type NormalizedFinish} from '@/src/lib/scanning/foil-detection';
import {normalizeLanguage} from '@/src/lib/scanning/language';

export const CATALOG_METADATA_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const CATALOG_PRICE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface CatalogCardRecord {
  game: string;
  setCode: string;
  setName: string;
  collectorNumber: string;
  cardName: string;
  rarity: string;
  year: number | null;
  language?: string | null;
  marketPrice: number | null;
  allowedFinishes: NormalizedFinish[];
  metadataUpdatedAt?: string | null;
  priceUpdatedAt?: string | null;
}

export interface CatalogLookupQuery {
  game: string | null;
  setCode: string | null;
  collectorNumber: string | null;
  cardName?: string | null;
  setName?: string | null;
  rarity?: string | null;
  language?: string | null;
}

export type CatalogMismatchReason =
  | 'not_found'
  | 'set_mismatch'
  | 'rarity_mismatch'
  | 'set_number_name_mismatch'
  | 'ambiguous_reprint'
  | 'unreadable_set_code';

export interface CatalogVerificationResult {
  matched: boolean;
  source: 'supabase_cache' | 'local_catalog' | 'live_catalog' | 'custom_lookup' | 'none';
  record: CatalogCardRecord | null;
  mismatchReason: CatalogMismatchReason | null;
  priceStale: boolean;
}

export type CatalogLookupFn = (
  query: CatalogLookupQuery,
) => Promise<CatalogCardRecord | null> | CatalogCardRecord | null;

export const LOCAL_REFERENCE_CATALOG: CatalogCardRecord[] = [
  {
    game: 'Pokémon',
    setCode: 'MEW',
    setName: 'Scarlet & Violet — 151',
    collectorNumber: '199/165',
    cardName: 'Charizard ex',
    rarity: 'Special Illustration Rare',
    year: 2023,
    marketPrice: 148.5,
    allowedFinishes: ['holo', 'etched'],
  },
  {
    game: 'Pokémon',
    setCode: 'PAL',
    setName: 'Paldea Evolved',
    collectorNumber: '203/193',
    cardName: 'Magikarp',
    rarity: 'Illustration Rare',
    year: 2023,
    marketPrice: 124.0,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'SVI',
    setName: 'Scarlet & Violet Base',
    collectorNumber: '025/198',
    cardName: 'Pikachu',
    rarity: 'Common',
    year: 2023,
    marketPrice: 0.45,
    allowedFinishes: ['normal', 'reverse_holo'],
  },
  {
    game: 'Pokémon',
    setCode: 'MEW',
    setName: 'Scarlet & Violet — 151',
    collectorNumber: '151/165',
    cardName: 'Mew ex',
    rarity: 'Double Rare',
    year: 2023,
    marketPrice: 9.75,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Magic: The Gathering',
    setCode: 'LTR',
    setName: 'The Lord of the Rings: Tales of Middle-earth',
    collectorNumber: '246',
    cardName: 'The One Ring',
    rarity: 'Mythic Rare',
    year: 2023,
    marketPrice: 82.0,
    allowedFinishes: ['normal', 'holo'],
  },
  {
    game: 'Magic: The Gathering',
    setCode: 'MH3',
    setName: 'Modern Horizons 3',
    collectorNumber: '029',
    cardName: 'Guide of Souls',
    rarity: 'Rare',
    year: 2024,
    marketPrice: 5.5,
    allowedFinishes: ['normal', 'holo'],
  },
  {
    game: 'Yu-Gi-Oh!',
    setCode: 'LOB',
    setName: 'Legend of Blue Eyes White Dragon',
    collectorNumber: 'LOB-EN001',
    cardName: 'Blue-Eyes White Dragon',
    rarity: 'Ultra Rare',
    year: 2002,
    marketPrice: 48.0,
    allowedFinishes: ['holo'],
  },
  {
    game: 'Disney Lorcana',
    setCode: 'TFC',
    setName: 'The First Chapter',
    collectorNumber: '207/204',
    cardName: 'Elsa - Spirit of Winter',
    rarity: 'Enchanted',
    year: 2023,
    marketPrice: 685.0,
    allowedFinishes: ['holo'],
  },
  {
    game: 'One Piece',
    setCode: 'OP05',
    setName: 'Awakening of the New Era',
    collectorNumber: 'OP05-119',
    cardName: 'Monkey.D.Luffy',
    rarity: 'Secret Rare',
    year: 2023,
    marketPrice: 34.0,
    allowedFinishes: ['holo'],
  },
];

export function extractCardNumberNumerator(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim().replace(/^#/, '');
  if (!trimmed) return null;
  const slashIdx = trimmed.indexOf('/');
  const part = slashIdx > 0 ? trimmed.slice(0, slashIdx).trim() : trimmed;
  return part || null;
}

const POKEMON_PRINTED_TO_TCGDEX_SET: Record<string, string> = {
  SVI: 'sv01',
  SV1: 'sv01',
  PAL: 'sv02',
  SV2: 'sv02',
  OBF: 'sv03',
  SV3: 'sv03',
  MEW: 'sv03.5',
  SV3PT5: 'sv03.5',
  PAR: 'sv04',
  SV4: 'sv04',
  PAF: 'sv04.5',
  SV4PT5: 'sv04.5',
  TEF: 'sv05',
  SV5: 'sv05',
  TWM: 'sv06',
  SV6: 'sv06',
  SFA: 'sv06.5',
  SV6PT5: 'sv06.5',
  SCR: 'sv07',
  SV7: 'sv07',
  SSP: 'sv08',
  SV8: 'sv08',
  PRE: 'sv08.5',
  SV8PT5: 'sv08.5',
  JTG: 'sv09',
  SV9: 'sv09',
  DRI: 'sv10',
  SV10: 'sv10',
  SVP: 'svp',
  PRSV: 'svp',
  CRZ: 'swsh12.5',
  SIT: 'swsh12',
  LOR: 'swsh11',
  ASR: 'swsh10',
  BRS: 'swsh9',
  FST: 'swsh8',
  CEL: 'cel25',
  EVS: 'swsh7',
  CRE: 'swsh6',
  BST: 'swsh5',
  VIV: 'swsh4',
  CPA: 'swsh3.5',
  DAA: 'swsh3',
  RCL: 'swsh2',
  SSH: 'swsh1',
};

export function resolvePokemonTcgdexSetId(rawSetCode: string | null | undefined): string | null {
  const cleaned = normalizeCodeToken(rawSetCode);
  if (!cleaned) return null;
  if (POKEMON_PRINTED_TO_TCGDEX_SET[cleaned]) {
    return POKEMON_PRINTED_TO_TCGDEX_SET[cleaned];
  }
  return cleaned.toLowerCase();
}

export function normalizeCodeToken(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function normalizeCollectorNumber(raw: string | null | undefined): string {
  const cleaned = normalizeCodeToken(raw);
  if (!cleaned) {
    return '';
  }
  const slashIdx = cleaned.indexOf('/');
  if (slashIdx > 0) {
    const left = cleaned.slice(0, slashIdx).replace(/^0+(?=\d)/, '');
    const right = cleaned.slice(slashIdx + 1).replace(/^0+(?=\d)/, '');
    return `${left}/${right}`;
  }
  return cleaned.replace(/^0+(?=\d)/, '');
}

function collectorNumbersMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeCollectorNumber(a);
  const nb = normalizeCollectorNumber(b);
  if (!na || !nb) {
    return false;
  }
  if (na === nb) {
    return true;
  }
  // Allow matching "199" against "199/165"
  const leftA = na.split('/')[0];
  const leftB = nb.split('/')[0];
  return Boolean(leftA && leftB && leftA === leftB && (na.includes('/') !== nb.includes('/')));
}

function normalizeGameToken(game: string | null | undefined): string {
  return (game ?? '')
    .trim()
    .toLowerCase()
    .replace(/é/g, 'e');
}

function isRarityCompatible(
  extractedRarity: string | null | undefined,
  catalogRarity: string | null | undefined,
): boolean {
  const ext = (extractedRarity ?? '').trim().toLowerCase();
  const cat = (catalogRarity ?? '').trim().toLowerCase();
  if (!ext || !cat) {
    return true;
  }
  if (ext === cat || cat.includes(ext) || ext.includes(cat)) {
    return true;
  }
  // Treat common abbreviations as compatible
  const aliasMap: Record<string, string[]> = {
    common: ['c'],
    uncommon: ['uc', 'u'],
    rare: ['r'],
    'mythic rare': ['mythic', 'm'],
    'super rare': ['sr'],
    'secret rare': ['sec', 'scr'],
    'ultra rare': ['ur'],
    'special illustration rare': ['sir'],
    'illustration rare': ['ir'],
    'double rare': ['rr'],
  };
  for (const [canonical, aliases] of Object.entries(aliasMap)) {
    const all = [canonical, ...aliases];
    if (all.includes(ext) && all.includes(cat)) {
      return true;
    }
  }
  return false;
}

function isSetNameCompatible(
  extractedSetName: string | null | undefined,
  catalogSetName: string | null | undefined,
): boolean {
  const ext = (extractedSetName ?? '').trim().toLowerCase();
  const cat = (catalogSetName ?? '').trim().toLowerCase();
  if (!ext || !cat) {
    return true;
  }
  if (ext === cat || cat.includes(ext) || ext.includes(cat)) {
    return true;
  }
  const extTokens = ext.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  const catTokens = new Set(cat.split(/[^a-z0-9]+/).filter((t) => t.length >= 3));
  if (extTokens.length === 0 || catTokens.size === 0) {
    return true;
  }
  return extTokens.some((tok) => catTokens.has(tok));
}

function normalizeNameTokens(raw: string | null | undefined): string[] {
  const cleaned = (raw ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  return cleaned.split(' ').filter((t) => t.length >= 2);
}

export function cardNamesFuzzyMatch(
  extractedName: string | null | undefined,
  catalogName: string | null | undefined,
): boolean {
  const extTokens = normalizeNameTokens(extractedName);
  const catTokens = normalizeNameTokens(catalogName);
  if (extTokens.length === 0 || catTokens.length === 0) {
    return true;
  }
  const extJoined = extTokens.join(' ');
  const catJoined = catTokens.join(' ');
  if (extJoined === catJoined || extJoined.includes(catJoined) || catJoined.includes(extJoined)) {
    return true;
  }
  const catSet = new Set(catTokens);
  const overlap = extTokens.filter((t) => catSet.has(t)).length;
  const minLen = Math.min(extTokens.length, catTokens.length);
  return overlap >= Math.max(1, Math.ceil(minLen * 0.6));
}

function isFresh(isoTimestamp: string | null | undefined, ttlMs: number, nowMs: number): boolean {
  if (!isoTimestamp) {
    return true;
  }
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) {
    return true;
  }
  return nowMs - ts <= ttlMs;
}

function lookupLocalCatalog(query: CatalogLookupQuery): CatalogCardRecord | null {
  const targetGame = normalizeGameToken(query.game);
  const targetSet = normalizeCodeToken(query.setCode);
  const targetNum = normalizeCollectorNumber(query.collectorNumber);
  const queryLang = query.language ? normalizeLanguage(query.language) : null;

  if (!targetSet || !targetNum) {
    return null;
  }

  for (const entry of LOCAL_REFERENCE_CATALOG) {
    if (targetGame && normalizeGameToken(entry.game) !== targetGame) {
      continue;
    }
    if (normalizeCodeToken(entry.setCode) !== targetSet) {
      continue;
    }
    if (!collectorNumbersMatch(entry.collectorNumber, targetNum)) {
      continue;
    }
    const entryLang = normalizeLanguage(entry.language ?? 'EN');
    if (queryLang && queryLang !== 'UNKNOWN' && entryLang !== queryLang) {
      continue;
    }
    return entry;
  }
  return null;
}

async function lookupSupabaseCatalogCache(
  query: CatalogLookupQuery,
  nowMs: number,
): Promise<{record: CatalogCardRecord | null; priceStale: boolean}> {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const targetGame = query.game?.trim();
  const targetSet = normalizeCodeToken(query.setCode);
  const targetNum = normalizeCollectorNumber(query.collectorNumber);
  const queryLang = query.language ? normalizeLanguage(query.language) : null;

  if (!supabaseUrl || !serviceRoleKey || !targetGame || !targetSet || !targetNum) {
    return {record: null, priceStale: false};
  }

  try {
    const client = createClient(supabaseUrl, serviceRoleKey, {
      auth: {persistSession: false, autoRefreshToken: false},
    });
    let sbQuery = client
      .from('card_catalog_cache')
      .select(
        'game, set_code, set_name, collector_number, card_name, rarity, release_year, finish, language, market_price_usd, allowed_finishes, metadata_updated_at, price_updated_at',
      )
      .eq('game', targetGame)
      .eq('set_code', targetSet)
      .eq('collector_number', targetNum);

    if (queryLang && queryLang !== 'UNKNOWN') {
      sbQuery = sbQuery.eq('language', queryLang);
    }

    const {data, error} = await sbQuery.limit(10);

    if (error || !data || data.length === 0) {
      return {record: null, priceStale: false};
    }

    type CacheRow = {
      game: string;
      set_code: string | null;
      set_name: string;
      collector_number: string | null;
      card_name: string;
      rarity: string | null;
      release_year: number | null;
      finish: string | null;
      language: string | null;
      market_price_usd: number | null;
      allowed_finishes: string[] | null;
      metadata_updated_at: string | null;
      price_updated_at: string | null;
    };

    const rows = data as CacheRow[];
    // Prefer a row with a non-null USD market price (preferring normal/holo over unknown)
    const sortedRows = [...rows].sort((a, b) => {
      const aHasPrice = a.market_price_usd !== null && a.market_price_usd !== undefined ? 1 : 0;
      const bHasPrice = b.market_price_usd !== null && b.market_price_usd !== undefined ? 1 : 0;
      if (aHasPrice !== bHasPrice) {
        return bHasPrice - aHasPrice;
      }
      const rank = (f: string | null) => (f === 'normal' ? 0 : f === 'holo' ? 1 : f === 'reverse_holo' ? 2 : 3);
      return rank(a.finish) - rank(b.finish);
    });

    const row = sortedRows[0];

    // Enforce 7-day metadata TTL
    if (!isFresh(row.metadata_updated_at, CATALOG_METADATA_TTL_MS, nowMs)) {
      return {record: null, priceStale: true};
    }

    const priceFresh = isFresh(row.price_updated_at, CATALOG_PRICE_TTL_MS, nowMs);

    const combinedFinishes = Array.from(
      new Set<NormalizedFinish>(
        rows.flatMap((r) => {
          const fromArray = (r.allowed_finishes ?? []) as NormalizedFinish[];
          const fromFinish = r.finish ? [r.finish as NormalizedFinish] : [];
          return [...fromArray, ...fromFinish];
        }),
      ),
    ).filter((f) => f !== 'unknown');

    return {
      record: {
        game: row.game,
        setCode: row.set_code ?? targetSet,
        setName: row.set_name,
        collectorNumber: row.collector_number ?? targetNum,
        cardName: row.card_name,
        rarity: row.rarity ?? '',
        year: row.release_year,
        language: row.language ?? 'EN',
        marketPrice: priceFresh && row.market_price_usd !== null ? Number(row.market_price_usd) : null,
        allowedFinishes:
          combinedFinishes.length > 0
            ? combinedFinishes
            : ((row.allowed_finishes ?? []) as NormalizedFinish[]),
        metadataUpdatedAt: row.metadata_updated_at,
        priceUpdatedAt: row.price_updated_at,
      },
      priceStale: !priceFresh,
    };
  } catch {
    // Gracefully fall back to local catalog if Supabase cache table is unreachable
    return {record: null, priceStale: false};
  }
}

async function lookupLiveFreeCatalog(
  query: CatalogLookupQuery,
  nowMs: number,
): Promise<CatalogCardRecord | null> {
  if (typeof fetch !== 'function') return null;
  const game = normalizeGameToken(query.game);
  const rawSet = query.setCode?.trim();
  const numerator = extractCardNumberNumerator(query.collectorNumber);
  if (!rawSet || !numerator) return null;

  const nowIso = new Date(nowMs).toISOString();
  const fetchJson = async (url: string): Promise<Record<string, unknown> | null> => {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(3500),
        headers: {Accept: 'application/json'},
      });
      if (!res.ok) return null;
      return (await res.json()) as Record<string, unknown>;
    } catch {
      return null;
    }
  };

  if (game.includes('pokemon')) {
    const tcgdexSet = resolvePokemonTcgdexSetId(rawSet);
    if (!tcgdexSet) return null;
    const unpadded = numerator.replace(/^0+(?=\d)/, '');
    const candidates = unpadded !== numerator ? [numerator, unpadded] : [numerator];
    const reqLang = normalizeLanguage(query.language);
    const langs = reqLang === 'JP' ? ['ja', 'en'] : ['en'];

    for (const langSlug of langs) {
      for (const numCandidate of candidates) {
        const data = await fetchJson(
          `https://api.tcgdex.net/v2/${langSlug}/cards/${encodeURIComponent(tcgdexSet)}-${encodeURIComponent(numCandidate)}`,
        );
        if (!data || typeof data.name !== 'string') continue;
        const setObj = (data.set as Record<string, unknown> | undefined) ?? {};
        const cardCountObj = (setObj.cardCount as Record<string, unknown> | undefined) ?? {};
        const officialCount =
          typeof cardCountObj.official === 'number' ? cardCountObj.official : null;
        const localId = typeof data.localId === 'string' ? data.localId : numCandidate;
        const formattedNumber =
          officialCount && !localId.includes('/')
            ? `${localId}/${String(officialCount).padStart(3, '0')}`
            : (query.collectorNumber?.trim() || localId);
        const releaseDate =
          typeof setObj.releaseDate === 'string' ? setObj.releaseDate : null;
        const yearMatch = releaseDate?.match(/^(\d{4})/);
        return {
          game: 'Pokémon',
          setCode: rawSet.toUpperCase(),
          setName: typeof setObj.name === 'string' ? setObj.name : rawSet.toUpperCase(),
          collectorNumber: formattedNumber,
          cardName: data.name,
          rarity: typeof data.rarity === 'string' ? data.rarity : 'Unknown',
          year: yearMatch ? Number(yearMatch[1]) : null,
          allowedFinishes: getAllowedFinishes({
            game: 'Pokémon',
            rarity: typeof data.rarity === 'string' ? data.rarity : null,
            cardName: data.name,
          }),
          language: langSlug === 'ja' ? 'JP' : 'EN',
          marketPrice: null,
          metadataUpdatedAt: nowIso,
          priceUpdatedAt: nowIso,
        };
      }
    }
    return null;
  }

  if (game.includes('magic')) {
    const data = await fetchJson(
      `https://api.scryfall.com/cards/${encodeURIComponent(rawSet.toLowerCase())}/${encodeURIComponent(numerator)}`,
    );
    if (!data || typeof data.name !== 'string') return null;
    const releasedAt = typeof data.released_at === 'string' ? data.released_at : null;
    const yearMatch = releasedAt?.match(/^(\d{4})/);
    const finishes = Array.isArray(data.finishes)
      ? data.finishes.filter((f): f is string => typeof f === 'string')
      : [];
    const normalizedFinishes = finishes
      .map((f) => (f === 'foil' ? 'holo' : f === 'etched' ? 'etched' : 'normal'))
      .filter((f): f is 'normal' | 'holo' | 'etched' =>
        f === 'normal' || f === 'holo' || f === 'etched',
      );
    return {
      game: 'Magic: The Gathering',
      setCode: typeof data.set === 'string' ? data.set.toUpperCase() : rawSet.toUpperCase(),
      setName: typeof data.set_name === 'string' ? data.set_name : rawSet.toUpperCase(),
      collectorNumber:
        typeof data.collector_number === 'string' ? data.collector_number : numerator,
      cardName: data.name,
      rarity: typeof data.rarity === 'string' ? data.rarity : 'Unknown',
      year: yearMatch ? Number(yearMatch[1]) : null,
      allowedFinishes: normalizedFinishes.length > 0 ? normalizedFinishes : ['normal', 'holo'],
      language: typeof data.lang === 'string' ? normalizeLanguage(data.lang) : 'EN',
      marketPrice: null,
      metadataUpdatedAt: nowIso,
      priceUpdatedAt: nowIso,
    };
  }

  return null;
}

export async function verifyCardAgainstCatalog(
  query: CatalogLookupQuery,
  options?: {
    customLookup?: CatalogLookupFn;
    nowMs?: number;
  },
): Promise<CatalogVerificationResult> {
  const nowMs = options?.nowMs ?? Date.now();

  if (!query.setCode?.trim() || !query.collectorNumber?.trim()) {
    return {
      matched: false,
      source: 'none',
      record: null,
      mismatchReason: 'not_found',
      priceStale: false,
    };
  }

  let record: CatalogCardRecord | null = null;
  let source: CatalogVerificationResult['source'] = 'none';
  let priceStale = false;

  if (options?.customLookup) {
    const found = await options.customLookup(query);
    if (found) {
      const metadataFresh = isFresh(found.metadataUpdatedAt, CATALOG_METADATA_TTL_MS, nowMs);
      if (metadataFresh) {
        priceStale = !isFresh(found.priceUpdatedAt, CATALOG_PRICE_TTL_MS, nowMs);
        const queryLang = query.language ? normalizeLanguage(query.language) : null;
        const foundLang = found.language ? normalizeLanguage(found.language) : null;
        const languageMismatched =
          Boolean(queryLang && queryLang !== 'UNKNOWN' && foundLang && foundLang !== queryLang);
        record =
          priceStale || languageMismatched ? {...found, marketPrice: null} : found;
        source = 'custom_lookup';
      }
    }
  } else {
    const cached = await lookupSupabaseCatalogCache(query, nowMs);
    if (cached.record) {
      record = cached.record;
      priceStale = cached.priceStale;
      source = 'supabase_cache';
    } else {
      const local = lookupLocalCatalog(query);
      if (local) {
        record = local;
        source = 'local_catalog';
      } else {
        const live = await lookupLiveFreeCatalog(query, nowMs);
        if (live) {
          record = live;
          source = 'live_catalog';
        }
      }
    }
  }

  if (!record) {
    return {
      matched: false,
      source: 'none',
      record: null,
      mismatchReason: 'not_found',
      priceStale,
    };
  }

  if (source !== 'live_catalog' && !isSetNameCompatible(query.setName, record.setName)) {
    return {
      matched: false,
      source,
      record,
      mismatchReason: 'set_mismatch',
      priceStale,
    };
  }

  if (!cardNamesFuzzyMatch(query.cardName, record.cardName)) {
    return {
      matched: false,
      source,
      record,
      mismatchReason: 'set_number_name_mismatch',
      priceStale,
    };
  }

  if (!isRarityCompatible(query.rarity, record.rarity)) {
    return {
      matched: false,
      source,
      record,
      mismatchReason: 'rarity_mismatch',
      priceStale,
    };
  }

  return {
    matched: true,
    source,
    record,
    mismatchReason: null,
    priceStale,
  };
}

export async function findCandidatePrintingsByName(params: {
  game?: string | null;
  cardName?: string | null;
  supabase?: SupabaseClient | null;
  limit?: number;
}): Promise<CandidatePrinting[]> {
  const limit = params.limit ?? 6;
  const targetName = (params.cardName ?? '').trim();
  if (!targetName) return [];
  const targetGame = normalizeGameToken(params.game);

  const candidates: CandidatePrinting[] = [];
  const seen = new Set<string>();
  const pushUnique = (c: CandidatePrinting) => {
    const key = `${c.setCode}:${c.collectorNumber}:${c.finish}`.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };

  if (params.supabase) {
    try {
      let query = params.supabase
        .from('card_catalog_cache')
        .select('game, set_code, set_name, collector_number, card_name, rarity, finish, market_price_usd, source')
        .ilike('card_name', `%${targetName}%`)
        .limit(limit * 2);
      if (params.game?.trim()) {
        query = query.eq('game', params.game.trim());
      }
      const {data} = await query;
      if (Array.isArray(data)) {
        for (const row of data as Array<{
          set_code: string | null;
          set_name: string | null;
          collector_number: string | null;
          card_name: string;
          rarity: string | null;
          finish: string | null;
          market_price_usd: number | null;
          source: string | null;
        }>) {
          if (!cardNamesFuzzyMatch(targetName, row.card_name)) continue;
          pushUnique({
            cardName: row.card_name,
            setCode: row.set_code ?? '',
            setName: row.set_name ?? '',
            collectorNumber: row.collector_number ?? '',
            rarity: row.rarity ?? null,
            finish: row.finish ?? 'normal',
            marketPrice:
              row.market_price_usd !== null && row.market_price_usd !== undefined
                ? Number(row.market_price_usd)
                : null,
            source: row.source ?? 'card_catalog_cache',
          });
          if (candidates.length >= limit) break;
        }
      }
    } catch {
      // Fall through to local catalog
    }
  }

  for (const entry of LOCAL_REFERENCE_CATALOG) {
    if (candidates.length >= limit) break;
    if (targetGame && normalizeGameToken(entry.game) !== targetGame) continue;
    if (!cardNamesFuzzyMatch(targetName, entry.cardName)) continue;
    pushUnique({
      cardName: entry.cardName,
      setCode: entry.setCode,
      setName: entry.setName,
      collectorNumber: entry.collectorNumber,
      rarity: entry.rarity,
      finish: entry.allowedFinishes[0] ?? 'normal',
      marketPrice: entry.marketPrice,
      source: 'local_catalog',
    });
  }

  return candidates.slice(0, limit);
}

export function evaluateCatalogCrossCheck(params: {
  cardName: string;
  setCode: string | null;
  collectorNumber: string | null;
  confidence: number;
  needsFinishReview: boolean;
  hasMarketQuote: boolean;
  catalogVerification: CatalogVerificationResult;
  candidatePrintings: CandidatePrinting[];
  aiDiagnosticReason?: string | null;
}): {
  status: 'matched' | 'needs_review';
  diagnosticReason: string | null;
  candidatePrintings: CandidatePrinting[];
} {
  const {
    cardName,
    setCode,
    confidence,
    needsFinishReview,
    hasMarketQuote,
    catalogVerification,
    candidatePrintings,
    aiDiagnosticReason,
  } = params;

  // 1. Explicit set_code + number mismatch against extracted card name
  if (
    catalogVerification.mismatchReason === 'set_number_name_mismatch' ||
    (catalogVerification.record && !cardNamesFuzzyMatch(cardName, catalogVerification.record.cardName))
  ) {
    const mergedCandidates = [...candidatePrintings];
    if (catalogVerification.record) {
      const rec = catalogVerification.record;
      const exists = mergedCandidates.some(
        (c) =>
          normalizeCodeToken(c.setCode) === normalizeCodeToken(rec.setCode) &&
          normalizeCollectorNumber(c.collectorNumber) === normalizeCollectorNumber(rec.collectorNumber),
      );
      if (!exists) {
        mergedCandidates.unshift({
          cardName: rec.cardName,
          setCode: rec.setCode,
          setName: rec.setName,
          collectorNumber: rec.collectorNumber,
          rarity: rec.rarity,
          finish: rec.allowedFinishes[0] ?? 'normal',
          marketPrice: rec.marketPrice,
          source: catalogVerification.source,
        });
      }
    }
    return {
      status: 'needs_review',
      diagnosticReason: 'set_number_name_mismatch',
      candidatePrintings: mergedCandidates,
    };
  }

  // 2. Missing/unreadable set_code -> check ambiguous reprints vs unreadable_set_code
  if (!setCode || !setCode.trim()) {
    return {
      status: 'needs_review',
      diagnosticReason:
        candidatePrintings.length > 1 ? 'ambiguous_reprint' : 'unreadable_set_code',
      candidatePrintings,
    };
  }

  // 3. Multiple reprints matched when catalog verification failed
  if (!catalogVerification.matched && candidatePrintings.length > 1) {
    return {
      status: 'needs_review',
      diagnosticReason: 'ambiguous_reprint',
      candidatePrintings,
    };
  }

  const confidentRead = confidence >= 0.75 && !needsFinishReview;
  if ((catalogVerification.matched && !needsFinishReview) || (hasMarketQuote && confidentRead)) {
    return {
      status: 'matched',
      diagnosticReason: null,
      candidatePrintings: [],
    };
  }

  return {
    status: 'needs_review',
    diagnosticReason:
      aiDiagnosticReason?.trim() ||
      (!hasMarketQuote
        ? 'Unmatched in catalog — verify card name, set, and collector number.'
        : 'Low read confidence or finish unclear — please review.'),
    candidatePrintings,
  };
}

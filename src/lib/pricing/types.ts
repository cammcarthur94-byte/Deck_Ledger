export type PriceSource =
  | 'scryfall'
  | 'ygoprodeck'
  | 'tcgdex'
  | 'lorcast'
  | 'swu_db'
  | 'justtcg'
  | 'tcgcsv'
  | 'manual_override';

export type PriceType =
  | 'market'
  | 'low'
  | 'mid'
  | 'trend'
  | 'avg'
  | 'manual_override';

export type PriceCurrency = 'USD' | 'EUR' | 'CAD' | 'GBP';

export type PriceConfidence = 'high' | 'medium' | 'low' | 'missing';

export interface MarketPriceQuote {
  card_key: string; // lowercase "game:set_code:card_number:lang:finish"
  source: PriceSource;
  price_type: PriceType;
  amount_raw: number; // Original numeric amount (never store 0 as a fake fallback)
  currency_raw: PriceCurrency;
  condition_basis: 'NM' | 'UNSPECIFIED';
  sample_size?: number | null;
  confidence: PriceConfidence;
  fetched_at: string; // ISO timestamp
  expires_at: string; // fetched_at + 24h
  is_stale?: boolean;
  is_en_ref?: boolean;
}

export interface PriceLookupInput {
  game: string;
  setCode?: string | null;
  setName?: string | null;
  cardNumber?: string | null;
  cardName?: string | null;
  language?: string | null;
  finish?: string | null;
  manualOverrideAmount?: number | null;
  manualOverrideCurrency?: PriceCurrency | null;
}

export interface PriceResolutionResult {
  card_key: string;
  quote: MarketPriceQuote | null;
  from_cache: boolean;
  missing_reason?: 'not_found' | 'non_english_unpriced' | 'upstream_unavailable';
}

export const PRICING_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const METADATA_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function normalizeGameSlug(game: string): string {
  const g = game.trim().toLowerCase();
  if (g === 'magic: the gathering' || g === 'magic' || g === 'mtg') return 'mtg';
  if (g === 'pokémon' || g === 'pokemon' || g === 'pokémon tcg' || g === 'pokemon tcg') {
    return 'pokemon';
  }
  if (g === 'yu-gi-oh!' || g === 'yugioh' || g === 'yu-gi-oh') return 'yugioh';
  if (g === 'disney lorcana' || g === 'lorcana') return 'lorcana';
  if (g === 'star wars: unlimited' || g === 'star wars unlimited' || g === 'swu') return 'swu';
  if (g === 'one piece' || g === 'one piece card game') return 'one_piece';
  if (g === 'flesh and blood' || g === 'fab') return 'fab';
  if (g === 'dragon ball super' || g === 'dbs') return 'dbs';
  if (g.includes('union arena') || g === 'unionarena' || g === 'ua') return 'union_arena';
  return g.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'tcg';
}

export function normalizeFinishSlug(finish: string | null | undefined): string {
  const f = (finish ?? 'normal').trim().toLowerCase();
  if (!f || f === 'unknown') return 'normal';
  if (f === 'foil') return 'holo';
  return f.replace(/[^a-z0-9_]+/g, '_');
}

export function normalizeLangSlug(language: string | null | undefined): string {
  const l = (language ?? 'en').trim().toLowerCase();
  if (!l || l === 'unknown' || l === 'english') return 'en';
  if (l === 'jpn' || l === 'japanese') return 'jp';
  return l;
}

export function buildCardKey(input: PriceLookupInput): string {
  const game = normalizeGameSlug(input.game);
  const setCode = (input.setCode || input.setName || 'unknown')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '');
  const cardNumber = (input.cardNumber || input.cardName || 'unknown')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
  const lang = normalizeLangSlug(input.language);
  const finish = normalizeFinishSlug(input.finish);
  return `${game}:${setCode}:${cardNumber}:${lang}:${finish}`;
}

export function isQuoteExpired(
  quote: Pick<MarketPriceQuote, 'expires_at' | 'fetched_at'>,
  nowMs: number = Date.now(),
): boolean {
  const expMs = Date.parse(quote.expires_at);
  if (Number.isFinite(expMs)) {
    return expMs <= nowMs;
  }
  const fetchedMs = Date.parse(quote.fetched_at);
  if (!Number.isFinite(fetchedMs)) {
    return true;
  }
  return fetchedMs + PRICING_TTL_MS <= nowMs;
}

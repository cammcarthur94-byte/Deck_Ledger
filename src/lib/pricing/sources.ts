import type {SupabaseClient} from '@supabase/supabase-js';
import {
  extractCardNumberNumerator,
  resolvePokemonTcgdexSetId,
} from '@/src/lib/scanning/catalogVerifier';
import {
  buildCardKey,
  normalizeFinishSlug,
  normalizeGameSlug,
  normalizeLangSlug,
  PRICING_TTL_MS,
  type MarketPriceQuote,
  type PriceCurrency,
  type PriceLookupInput,
  type PriceSource,
  type PriceType,
} from '@/src/lib/pricing/types';

export type PricingFetchFn = typeof fetch;

function parsePositiveAmount(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null;
  }
  if (typeof val === 'string' && val.trim()) {
    const n = Number.parseFloat(val.trim());
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
  }
  return null;
}

function buildQuote(params: {
  input: PriceLookupInput;
  source: PriceSource;
  price_type: PriceType;
  amount_raw: number;
  currency_raw: PriceCurrency;
  condition_basis?: 'NM' | 'UNSPECIFIED';
  confidence?: 'high' | 'medium' | 'low';
  sample_size?: number | null;
  nowMs?: number;
}): MarketPriceQuote {
  const nowMs = params.nowMs ?? Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + PRICING_TTL_MS).toISOString();
  return {
    card_key: buildCardKey(params.input),
    source: params.source,
    price_type: params.price_type,
    amount_raw: params.amount_raw,
    currency_raw: params.currency_raw,
    condition_basis: params.condition_basis ?? 'NM',
    sample_size: params.sample_size ?? null,
    confidence: params.confidence ?? 'high',
    fetched_at: fetchedAt,
    expires_at: expiresAt,
    is_stale: false,
  };
}

async function fetchJsonSafe(
  url: string,
  fetchImpl: PricingFetchFn,
): Promise<Record<string, unknown> | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 4000) : undefined;
  try {
    const res = await fetchImpl(url, {
      headers: {Accept: 'application/json', 'User-Agent': 'DeckLedger/1.0'},
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as unknown;
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * 1. Scryfall (Magic: The Gathering)
 * https://api.scryfall.com/cards/{set}/{number} or /cards/named?fuzzy={name}
 */
export async function fetchScryfallQuote(
  input: PriceLookupInput,
  fetchImpl: PricingFetchFn = fetch,
  nowMs?: number,
): Promise<MarketPriceQuote | null> {
  const lang = normalizeLangSlug(input.language);
  // Scryfall prices object reflects English TCGplayer/Cardmarket printings
  if (lang !== 'en') return null;

  const setCode = input.setCode?.trim().toLowerCase();
  const num = input.cardNumber?.trim().replace(/^#/, '').split('/')[0];
  let data: Record<string, unknown> | null = null;

  if (setCode && num) {
    data = await fetchJsonSafe(
      `https://api.scryfall.com/cards/${encodeURIComponent(setCode)}/${encodeURIComponent(num)}`,
      fetchImpl,
    );
  }
  if (!data && input.cardName?.trim()) {
    const setParam = setCode ? `&set=${encodeURIComponent(setCode)}` : '';
    data = await fetchJsonSafe(
      `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(input.cardName.trim())}${setParam}`,
      fetchImpl,
    );
  }
  if (!data) return null;

  const prices = (data.prices as Record<string, unknown> | undefined) ?? {};
  const finish = normalizeFinishSlug(input.finish);

  let amount: number | null = null;
  let currency: PriceCurrency = 'USD';
  let usedBaseFallback = false;

  if (finish === 'etched') {
    amount =
      parsePositiveAmount(prices.usd_etched) ??
      parsePositiveAmount(prices.usd_foil) ??
      parsePositiveAmount(prices.usd);
    if (!parsePositiveAmount(prices.usd_etched) && !parsePositiveAmount(prices.usd_foil) && amount) {
      usedBaseFallback = true;
    }
  } else if (finish === 'holo') {
    amount = parsePositiveAmount(prices.usd_foil) ?? parsePositiveAmount(prices.eur_foil);
    if (!parsePositiveAmount(prices.usd_foil) && parsePositiveAmount(prices.eur_foil)) {
      currency = 'EUR';
    }
    if (!amount) {
      amount = parsePositiveAmount(prices.usd) ?? parsePositiveAmount(prices.eur);
      if (!parsePositiveAmount(prices.usd) && parsePositiveAmount(prices.eur)) {
        currency = 'EUR';
      }
      if (amount) usedBaseFallback = true;
    }
  } else {
    amount = parsePositiveAmount(prices.usd) ?? parsePositiveAmount(prices.eur);
    if (!parsePositiveAmount(prices.usd) && parsePositiveAmount(prices.eur)) {
      currency = 'EUR';
    }
  }

  if (!amount) return null;

  return buildQuote({
    input,
    source: 'scryfall',
    price_type: 'market',
    amount_raw: amount,
    currency_raw: currency,
    condition_basis: 'NM',
    confidence: setCode && num && !usedBaseFallback ? 'high' : 'medium',
    nowMs,
  });
}

/**
 * 2. YGOProDeck (Yu-Gi-Oh!)
 * https://db.ygoprodeck.com/api/v7/cardinfo.php?name=...
 */
export async function fetchYgoprodeckQuote(
  input: PriceLookupInput,
  fetchImpl: PricingFetchFn = fetch,
  nowMs?: number,
): Promise<MarketPriceQuote | null> {
  const lang = normalizeLangSlug(input.language);
  if (lang !== 'en') return null;

  const name = input.cardName?.trim();
  if (!name) return null;

  const data = await fetchJsonSafe(
    `https://db.ygoprodeck.com/api/v7/cardinfo.php?name=${encodeURIComponent(name)}`,
    fetchImpl,
  );
  const rows = Array.isArray(data?.data) ? (data.data as Array<Record<string, unknown>>) : [];
  if (rows.length === 0) return null;

  const card = rows[0];
  const cardPrices = Array.isArray(card.card_prices)
    ? (card.card_prices as Array<Record<string, unknown>>)
    : [];
  if (cardPrices.length === 0) return null;

  const priceObj = cardPrices[0];
  const tcgp = parsePositiveAmount(priceObj.tcgplayer_price);
  const cm = parsePositiveAmount(priceObj.cardmarket_price);

  if (tcgp) {
    return buildQuote({
      input,
      source: 'ygoprodeck',
      price_type: 'market',
      amount_raw: tcgp,
      currency_raw: 'USD',
      condition_basis: 'NM',
      confidence: 'medium',
      nowMs,
    });
  }
  if (cm) {
    return buildQuote({
      input,
      source: 'ygoprodeck',
      price_type: 'trend',
      amount_raw: cm,
      currency_raw: 'EUR',
      condition_basis: 'NM',
      confidence: 'medium',
      nowMs,
    });
  }
  return null;
}

const TCGDEX_LANG_MAP: Record<string, string> = {
  en: 'en',
  fr: 'fr',
  de: 'de',
  es: 'es',
  it: 'it',
  pt: 'pt',
  jp: 'ja',
  ja: 'ja',
};

/**
 * 3. TCGdex (Pokémon — supports localized endpoints en/fr/de/es/it/pt/ja)
 * https://api.tcgdex.net/v2/{lang}/cards/{set}-{number}
 */
export async function fetchTcgdexQuote(
  input: PriceLookupInput,
  fetchImpl: PricingFetchFn = fetch,
  nowMs?: number,
): Promise<MarketPriceQuote | null> {
  const lang = normalizeLangSlug(input.language);
  const tcgdexLang = TCGDEX_LANG_MAP[lang];
  if (!tcgdexLang) return null;

  const setCode = resolvePokemonTcgdexSetId(input.setCode);
  const rawNum = extractCardNumberNumerator(input.cardNumber);
  if (!setCode || !rawNum) return null;

  const unpadded = rawNum.replace(/^0+(?=\d)/, '');
  const numCandidates = unpadded !== rawNum ? [rawNum, unpadded] : [rawNum];

  let data: Record<string, unknown> | null = null;
  for (const num of numCandidates) {
    data = await fetchJsonSafe(
      `https://api.tcgdex.net/v2/${tcgdexLang}/cards/${encodeURIComponent(setCode)}-${encodeURIComponent(num)}`,
      fetchImpl,
    );
    if (data) break;
  }
  if (!data) return null;

  const pricing = (data.pricing as Record<string, unknown> | undefined) ?? {};
  const tcgplayer = (pricing.tcgplayer as Record<string, unknown> | undefined) ?? {};
  const cardmarket = (pricing.cardmarket as Record<string, unknown> | undefined) ?? {};
  const finish = normalizeFinishSlug(input.finish);

  // Check TCGplayer USD pricing (primarily English)
  if (lang === 'en') {
    const finishBucket =
      finish === 'reverse_holo'
        ? (tcgplayer['reverse-holofoil'] as Record<string, unknown> | undefined)
        : finish === 'holo'
          ? (tcgplayer.holofoil as Record<string, unknown> | undefined)
          : (tcgplayer.normal as Record<string, unknown> | undefined);

    const tcgMarket =
      parsePositiveAmount(finishBucket?.marketPrice) ??
      parsePositiveAmount(finishBucket?.midPrice) ??
      parsePositiveAmount((tcgplayer.holofoil as Record<string, unknown> | undefined)?.marketPrice) ??
      parsePositiveAmount((tcgplayer.normal as Record<string, unknown> | undefined)?.marketPrice);

    if (tcgMarket) {
      return buildQuote({
        input,
        source: 'tcgdex',
        price_type: 'market',
        amount_raw: tcgMarket,
        currency_raw: 'USD',
        condition_basis: 'NM',
        confidence: 'high',
        nowMs,
      });
    }
  }

  // Fallback to Cardmarket EUR trend/avg (useful for EU languages fr/de/es/it/pt)
  const cmTrend =
    finish === 'holo' || finish === 'reverse_holo'
      ? parsePositiveAmount(cardmarket['trend-holo']) ?? parsePositiveAmount(cardmarket.trend)
      : parsePositiveAmount(cardmarket.trend) ?? parsePositiveAmount(cardmarket.avg);

  if (cmTrend) {
    return buildQuote({
      input,
      source: 'tcgdex',
      price_type: 'trend',
      amount_raw: cmTrend,
      currency_raw: 'EUR',
      condition_basis: 'NM',
      confidence: 'medium',
      nowMs,
    });
  }

  return null;
}

/**
 * 4. Lorcast (Disney Lorcana)
 * https://api.lorcast.com/v0/cards/{set}/{number}
 */
export async function fetchLorcastQuote(
  input: PriceLookupInput,
  fetchImpl: PricingFetchFn = fetch,
  nowMs?: number,
): Promise<MarketPriceQuote | null> {
  const lang = normalizeLangSlug(input.language);
  if (lang !== 'en') return null;

  const setCode = input.setCode?.trim().toLowerCase();
  const num = input.cardNumber?.trim().replace(/^#/, '').split('/')[0];
  if (!setCode || !num) return null;

  const data = await fetchJsonSafe(
    `https://api.lorcast.com/v0/cards/${encodeURIComponent(setCode)}/${encodeURIComponent(num)}`,
    fetchImpl,
  );
  if (!data) return null;

  const prices = (data.prices as Record<string, unknown> | undefined) ?? {};
  const finish = normalizeFinishSlug(input.finish);
  const amount =
    finish === 'holo'
      ? parsePositiveAmount(prices.usd_foil) ?? parsePositiveAmount(prices.usd)
      : parsePositiveAmount(prices.usd);

  if (!amount) return null;

  return buildQuote({
    input,
    source: 'lorcast',
    price_type: 'market',
    amount_raw: amount,
    currency_raw: 'USD',
    condition_basis: 'NM',
    confidence: 'high',
    nowMs,
  });
}

/**
 * 5. SWU-DB (Star Wars: Unlimited)
 * https://api.swu-db.com/cards/{set}/{number}
 */
export async function fetchSwuDbQuote(
  input: PriceLookupInput,
  fetchImpl: PricingFetchFn = fetch,
  nowMs?: number,
): Promise<MarketPriceQuote | null> {
  const lang = normalizeLangSlug(input.language);
  if (lang !== 'en') return null;

  const setCode = input.setCode?.trim().toUpperCase();
  const num = input.cardNumber?.trim().replace(/^#/, '').split('/')[0];
  if (!setCode || !num) return null;

  const data = await fetchJsonSafe(
    `https://api.swu-db.com/cards/${encodeURIComponent(setCode)}/${encodeURIComponent(num)}`,
    fetchImpl,
  );
  if (!data) return null;

  const market = parsePositiveAmount(data.MarketPrice);
  const low = parsePositiveAmount(data.LowPrice);
  const amount = market ?? low;
  if (!amount) return null;

  return buildQuote({
    input,
    source: 'swu_db',
    price_type: market ? 'market' : 'low',
    amount_raw: amount,
    currency_raw: 'USD',
    condition_basis: 'NM',
    confidence: 'high',
    nowMs,
  });
}

/**
 * 6. TCGCSV fallback from Supabase card_catalog_cache
 */
export async function lookupTcgcsvCacheQuote(
  input: PriceLookupInput,
  supabase: SupabaseClient | null,
  nowMs?: number,
): Promise<MarketPriceQuote | null> {
  if (!supabase) return null;
  const lang = normalizeLangSlug(input.language);
  if (lang !== 'en') return null;

  const finish = normalizeFinishSlug(input.finish);
  let query = supabase
    .from('card_catalog_cache')
    .select('market_price_usd, low_price_usd, mid_price_usd, price_updated_at')
    .eq('source', 'tcgcsv')
    .eq('finish', finish)
    .limit(1);

  if (input.setCode?.trim()) {
    query = query.ilike('set_code', input.setCode.trim());
  }
  if (input.cardNumber?.trim()) {
    query = query.ilike('collector_number', input.cardNumber.trim());
  } else if (input.cardName?.trim()) {
    query = query.ilike('card_name', input.cardName.trim());
  } else {
    return null;
  }

  const {data, error} = await query.maybeSingle();
  if (error || !data) return null;

  const row = data as {
    market_price_usd?: number | null;
    low_price_usd?: number | null;
    mid_price_usd?: number | null;
    price_updated_at?: string | null;
  };
  const market = parsePositiveAmount(row.market_price_usd);
  const mid = parsePositiveAmount(row.mid_price_usd);
  const low = parsePositiveAmount(row.low_price_usd);
  const amount = market ?? mid ?? low;
  if (!amount) return null;

  const ts = nowMs ?? Date.now();
  const fetchedAt = row.price_updated_at || new Date(ts).toISOString();
  const fetchedMs = Date.parse(fetchedAt);
  const expiresAt = new Date(
    (Number.isFinite(fetchedMs) ? fetchedMs : ts) + PRICING_TTL_MS,
  ).toISOString();

  return {
    card_key: buildCardKey(input),
    source: 'tcgcsv',
    price_type: market ? 'market' : mid ? 'mid' : 'low',
    amount_raw: amount,
    currency_raw: 'USD',
    condition_basis: 'NM',
    sample_size: null,
    confidence: 'high',
    fetched_at: fetchedAt,
    expires_at: expiresAt,
    is_stale: Date.parse(expiresAt) <= ts,
  };
}

/**
 * 7. JustTCG (Optional commercial condition-specific provider, e.g. Union Arena 8k+ cards)
 * Gated by JUSTTCG_API_KEY; returns null when unconfigured so TCGCSV/catalog cache stays primary.
 */
export async function fetchJustTcgQuote(
  input: PriceLookupInput,
  fetchImpl: PricingFetchFn = fetch,
  nowMs?: number,
  apiKeyOverride?: string | null,
): Promise<MarketPriceQuote | null> {
  const apiKey =
    apiKeyOverride ??
    (typeof process !== 'undefined' ? process.env?.JUSTTCG_API_KEY : undefined);
  if (!apiKey?.trim()) {
    return null;
  }

  const queryTerm = (input.cardNumber || input.cardName || '').trim();
  if (!queryTerm) return null;

  try {
    const gameSlug = normalizeGameSlug(input.game);
    const url = new URL('https://api.justtcg.com/v1/cards');
    url.searchParams.set('game', gameSlug === 'union_arena' ? 'union-arena' : gameSlug);
    url.searchParams.set('q', queryTerm);
    const res = await fetchImpl(url.toString(), {
      headers: {'x-api-key': apiKey.trim()},
    });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      data?: Array<{
        variants?: Array<{condition?: string; printing?: string; price?: number}>;
      }>;
    };
    const variants = json.data?.[0]?.variants ?? [];
    const nmVariant =
      variants.find((v) => (v.condition ?? '').toUpperCase() === 'NM') ?? variants[0];
    const amount = parsePositiveAmount(nmVariant?.price);
    if (!amount) return null;

    return buildQuote({
      input,
      source: 'justtcg',
      price_type: 'market',
      amount_raw: amount,
      currency_raw: 'USD',
      condition_basis:
        (nmVariant?.condition ?? '').toUpperCase() === 'NM' ? 'NM' : 'UNSPECIFIED',
      confidence: 'high',
      nowMs,
    });
  } catch {
    return null;
  }
}

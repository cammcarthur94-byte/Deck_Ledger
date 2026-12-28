import type {SupabaseClient} from '@supabase/supabase-js';
import {
  fetchJustTcgQuote,
  fetchLorcastQuote,
  fetchScryfallQuote,
  fetchSwuDbQuote,
  fetchTcgdexQuote,
  fetchYgoprodeckQuote,
  lookupTcgcsvCacheQuote,
  type PricingFetchFn,
} from '@/src/lib/pricing/sources';
import {
  buildCardKey,
  isQuoteExpired,
  normalizeFinishSlug,
  normalizeGameSlug,
  normalizeLangSlug,
  PRICING_TTL_MS,
  type MarketPriceQuote,
  type PriceLookupInput,
  type PriceResolutionResult,
  type PriceSource,
  type PriceType,
} from '@/src/lib/pricing/types';

// In-memory cache for offline demo / unit tests
const inMemoryQuoteCache = new Map<string, MarketPriceQuote>();

export function resetPricingRouterCacheForTest(): void {
  inMemoryQuoteCache.clear();
}

export function seedPricingRouterCacheForTest(quote: MarketPriceQuote): void {
  inMemoryQuoteCache.set(quote.card_key, {...quote});
}

async function readCachedQuote(
  cardKey: string,
  supabase: SupabaseClient | null,
): Promise<MarketPriceQuote | null> {
  if (supabase) {
    const {data, error} = await supabase
      .from('card_catalog_cache')
      .select(
        'card_key, source, price_type, market_price_usd, currency_raw, condition_basis, sample_size, confidence, price_updated_at, expires_at',
      )
      .eq('card_key', cardKey)
      .maybeSingle();

    if (!error && data) {
      const row = data as {
        card_key?: string | null;
        source?: string | null;
        price_type?: string | null;
        market_price_usd?: number | null;
        currency_raw?: string | null;
        condition_basis?: string | null;
        sample_size?: number | null;
        confidence?: string | null;
        price_updated_at?: string | null;
        expires_at?: string | null;
      };
      const amount = Number(row.market_price_usd);
      if (Number.isFinite(amount) && amount > 0 && row.price_updated_at) {
        const fetchedMs = Date.parse(row.price_updated_at);
        const expiresAt =
          row.expires_at ??
          new Date((Number.isFinite(fetchedMs) ? fetchedMs : Date.now()) + PRICING_TTL_MS).toISOString();
        return {
          card_key: row.card_key || cardKey,
          source: (row.source as PriceSource) || 'tcgcsv',
          price_type: (row.price_type as PriceType) || 'market',
          amount_raw: Math.round(amount * 100) / 100,
          currency_raw:
            row.currency_raw === 'EUR' ||
            row.currency_raw === 'CAD' ||
            row.currency_raw === 'GBP'
              ? row.currency_raw
              : 'USD',
          condition_basis: row.condition_basis === 'UNSPECIFIED' ? 'UNSPECIFIED' : 'NM',
          sample_size: row.sample_size ?? null,
          confidence:
            row.confidence === 'medium' || row.confidence === 'low'
              ? row.confidence
              : 'high',
          fetched_at: row.price_updated_at,
          expires_at: expiresAt,
          is_stale: false,
        };
      }
    }
  }

  return inMemoryQuoteCache.get(cardKey) ?? null;
}

async function writeCachedQuote(
  input: PriceLookupInput,
  quote: MarketPriceQuote,
  supabase: SupabaseClient | null,
): Promise<void> {
  // Never store 0 as a fake fallback
  if (!Number.isFinite(quote.amount_raw) || quote.amount_raw <= 0) {
    return;
  }

  inMemoryQuoteCache.set(quote.card_key, {...quote, is_stale: false});

  if (!supabase) return;

  const finish = normalizeFinishSlug(input.finish);
  const safeFinish =
    finish === 'normal' || finish === 'holo' || finish === 'reverse_holo' || finish === 'etched'
      ? finish
      : 'unknown';

  await supabase.from('card_catalog_cache').upsert(
    {
      card_key: quote.card_key,
      source: quote.source,
      game: input.game.trim() || 'Trading Cards',
      card_name: input.cardName?.trim() || input.cardNumber?.trim() || 'Unknown Card',
      set_name: input.setName?.trim() || input.setCode?.trim() || 'Unknown Set',
      set_code: input.setCode?.trim() || null,
      collector_number: input.cardNumber?.trim() || null,
      finish: safeFinish,
      language: normalizeLangSlug(input.language),
      price_type: quote.price_type,
      currency_raw: quote.currency_raw,
      condition_basis: quote.condition_basis,
      sample_size: quote.sample_size ?? null,
      confidence: quote.confidence,
      market_price_usd: quote.currency_raw === 'USD' ? quote.amount_raw : quote.amount_raw,
      metadata_updated_at: quote.fetched_at,
      price_updated_at: quote.fetched_at,
      expires_at: quote.expires_at,
      updated_at: quote.fetched_at,
    },
    {onConflict: 'card_key'},
  );
}

export async function resolveMarketPriceQuote(
  input: PriceLookupInput,
  deps: {
    supabase?: SupabaseClient | null;
    fetchImpl?: PricingFetchFn;
    nowMs?: number;
    allowEnglishRefFallback?: boolean;
  } = {},
): Promise<PriceResolutionResult> {
  const nowMs = deps.nowMs ?? Date.now();
  const supabase = deps.supabase ?? null;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const cardKey = buildCardKey(input);

  // 0. Manual override takes precedence
  if (
    typeof input.manualOverrideAmount === 'number' &&
    Number.isFinite(input.manualOverrideAmount) &&
    input.manualOverrideAmount > 0
  ) {
    const fetchedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + PRICING_TTL_MS).toISOString();
    return {
      card_key: cardKey,
      from_cache: false,
      quote: {
        card_key: cardKey,
        source: 'manual_override',
        price_type: 'manual_override',
        amount_raw: Math.round(input.manualOverrideAmount * 100) / 100,
        currency_raw: input.manualOverrideCurrency ?? 'USD',
        condition_basis: 'NM',
        sample_size: null,
        confidence: 'high',
        fetched_at: fetchedAt,
        expires_at: expiresAt,
        is_stale: false,
      },
    };
  }

  // 1. Check 24-hour cache first
  const cached = await readCachedQuote(cardKey, supabase);
  if (cached && !isQuoteExpired(cached, nowMs)) {
    return {
      card_key: cardKey,
      from_cache: true,
      quote: {...cached, is_stale: false},
    };
  }

  // 2. Route to game-specific free keyless provider
  const gameSlug = normalizeGameSlug(input.game);
  const lang = normalizeLangSlug(input.language);
  let fresh: MarketPriceQuote | null = null;

  if (gameSlug === 'mtg') {
    fresh = await fetchScryfallQuote(input, fetchImpl, nowMs);
  } else if (gameSlug === 'yugioh') {
    fresh = await fetchYgoprodeckQuote(input, fetchImpl, nowMs);
  } else if (gameSlug === 'pokemon') {
    fresh = await fetchTcgdexQuote(input, fetchImpl, nowMs);
  } else if (gameSlug === 'lorcana') {
    fresh = await fetchLorcastQuote(input, fetchImpl, nowMs);
  } else if (gameSlug === 'swu') {
    fresh = await fetchSwuDbQuote(input, fetchImpl, nowMs);
  } else if (gameSlug === 'union_arena') {
    fresh = await fetchJustTcgQuote(input, fetchImpl, nowMs);
  }

  // 3. Fallback to TCGCSV in card_catalog_cache (English only)
  if (!fresh) {
    fresh = await lookupTcgcsvCacheQuote(input, supabase, nowMs);
  }

  // 3b. Optional English-counterpart fallback for JP/non-EN cards
  if (!fresh && lang !== 'en' && deps.allowEnglishRefFallback) {
    const enInput: PriceLookupInput = {...input, language: 'EN'};
    let enQuote: MarketPriceQuote | null = null;
    if (gameSlug === 'mtg') {
      enQuote = await fetchScryfallQuote(enInput, fetchImpl, nowMs);
    } else if (gameSlug === 'yugioh') {
      enQuote = await fetchYgoprodeckQuote(enInput, fetchImpl, nowMs);
    } else if (gameSlug === 'pokemon') {
      enQuote = await fetchTcgdexQuote(enInput, fetchImpl, nowMs);
    } else if (gameSlug === 'lorcana') {
      enQuote = await fetchLorcastQuote(enInput, fetchImpl, nowMs);
    } else if (gameSlug === 'swu') {
      enQuote = await fetchSwuDbQuote(enInput, fetchImpl, nowMs);
    }
    if (!enQuote) {
      enQuote = await lookupTcgcsvCacheQuote(enInput, supabase, nowMs);
    }
    if (enQuote && enQuote.amount_raw > 0) {
      fresh = {
        ...enQuote,
        card_key: cardKey,
        confidence: enQuote.confidence === 'high' ? 'medium' : enQuote.confidence,
        is_en_ref: true,
      };
    }
  }

  if (fresh && fresh.amount_raw > 0) {
    await writeCachedQuote(input, fresh, supabase);
    return {
      card_key: cardKey,
      from_cache: false,
      quote: fresh,
    };
  }

  // 4. If upstream missed/failed, return stale cached quote if we had one
  if (cached) {
    return {
      card_key: cardKey,
      from_cache: true,
      quote: {...cached, is_stale: true},
    };
  }

  return {
    card_key: cardKey,
    from_cache: false,
    quote: null,
    missing_reason: lang !== 'en' ? 'non_english_unpriced' : 'not_found',
  };
}

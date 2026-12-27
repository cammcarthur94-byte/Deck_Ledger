import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  resetPricingRouterCacheForTest,
  resolveMarketPriceQuote,
  seedPricingRouterCacheForTest,
} from '@/src/lib/pricing/router';
import {buildCardKey, PRICING_TTL_MS} from '@/src/lib/pricing/types';

function mockJsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 404,
    json: async () => body,
  } as unknown as Response;
}

describe('Keyless Market-Pricing Router & card_catalog_cache TTL', () => {
  beforeEach(() => {
    resetPricingRouterCacheForTest();
  });

  it('builds canonical lowercase card_key across games, languages, and finishes', () => {
    expect(
      buildCardKey({
        game: 'Magic: The Gathering',
        setCode: 'MH3',
        cardNumber: '224',
        language: 'EN',
        finish: 'foil',
      }),
    ).toBe('mtg:mh3:224:en:holo');

    expect(
      buildCardKey({
        game: 'Pokémon',
        setCode: 'MEW',
        cardNumber: '199/165',
        language: 'Japanese',
        finish: 'holo',
      }),
    ).toBe('pokemon:mew:199/165:jp:holo');
  });

  it('routes MTG, Yu-Gi-Oh!, Pokémon, Lorcana, and SWU to their keyless APIs', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('api.scryfall.com')) {
        return mockJsonResponse({prices: {usd: '12.50', usd_foil: '28.99'}});
      }
      if (url.includes('db.ygoprodeck.com')) {
        return mockJsonResponse({data: [{card_prices: [{tcgplayer_price: '4.25'}]}]});
      }
      if (url.includes('api.tcgdex.net/v2/en/')) {
        return mockJsonResponse({
          pricing: {tcgplayer: {holofoil: {marketPrice: 148.5}}},
        });
      }
      if (url.includes('api.lorcast.com')) {
        return mockJsonResponse({prices: {usd: '19.00', usd_foil: '44.00'}});
      }
      if (url.includes('api.swu-db.com')) {
        return mockJsonResponse({MarketPrice: '31.75', LowPrice: '28.00'});
      }
      return mockJsonResponse({}, false);
    });

    const mtg = await resolveMarketPriceQuote(
      {game: 'Magic: The Gathering', setCode: 'MH3', cardNumber: '224', finish: 'foil'},
      {fetchImpl: fetchMock},
    );
    expect(mtg.quote?.source).toBe('scryfall');
    expect(mtg.quote?.amount_raw).toBe(28.99);
    expect(mtg.quote?.currency_raw).toBe('USD');

    const ygo = await resolveMarketPriceQuote(
      {game: 'Yu-Gi-Oh!', cardName: 'Dark Magician'},
      {fetchImpl: fetchMock},
    );
    expect(ygo.quote?.source).toBe('ygoprodeck');
    expect(ygo.quote?.amount_raw).toBe(4.25);

    const pkm = await resolveMarketPriceQuote(
      {game: 'Pokémon', setCode: 'MEW', cardNumber: '199/165', finish: 'holo'},
      {fetchImpl: fetchMock},
    );
    expect(pkm.quote?.source).toBe('tcgdex');
    expect(pkm.quote?.amount_raw).toBe(148.5);

    const lor = await resolveMarketPriceQuote(
      {game: 'Disney Lorcana', setCode: '001', cardNumber: '110', finish: 'holo'},
      {fetchImpl: fetchMock},
    );
    expect(lor.quote?.source).toBe('lorcast');
    expect(lor.quote?.amount_raw).toBe(44);

    const swu = await resolveMarketPriceQuote(
      {game: 'Star Wars: Unlimited', setCode: 'SOR', cardNumber: '087'},
      {fetchImpl: fetchMock},
    );
    expect(swu.quote?.source).toBe('swu_db');
    expect(swu.quote?.amount_raw).toBe(31.75);
  });

  it('uses 24h cached quote without calling upstream, and returns is_stale when expired and upstream fails', async () => {
    const now = Date.parse('2026-12-26T12:00:00.000Z');
    const fetchMock = vi.fn(async () =>
      mockJsonResponse({prices: {usd: '15.00'}}),
    );

    const first = await resolveMarketPriceQuote(
      {game: 'MTG', setCode: 'MH3', cardNumber: '100', finish: 'normal'},
      {fetchImpl: fetchMock, nowMs: now},
    );
    expect(first.from_cache).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 2 hours later -> cache hit, 0 extra upstream fetches
    const second = await resolveMarketPriceQuote(
      {game: 'MTG', setCode: 'MH3', cardNumber: '100', finish: 'normal'},
      {fetchImpl: fetchMock, nowMs: now + 2 * 60 * 60 * 1000},
    );
    expect(second.from_cache).toBe(true);
    expect(second.quote?.is_stale).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 25 hours later (expired) + upstream fails -> returns stale quote safely
    const failingFetch = vi.fn(async () => mockJsonResponse({}, false));
    const third = await resolveMarketPriceQuote(
      {game: 'MTG', setCode: 'MH3', cardNumber: '100', finish: 'normal'},
      {fetchImpl: failingFetch, nowMs: now + PRICING_TTL_MS + 60 * 60 * 1000},
    );
    expect(third.from_cache).toBe(true);
    expect(third.quote?.is_stale).toBe(true);
    expect(third.quote?.amount_raw).toBe(15);
  });

  it('does not leak English prices to non-English cards on English-only sources, and supports localized TCGdex', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('api.tcgdex.net/v2/fr/')) {
        return mockJsonResponse({
          pricing: {cardmarket: {'trend-holo': 22.4}},
        });
      }
      return mockJsonResponse({prices: {usd: '99.00'}});
    });

    const jpMtg = await resolveMarketPriceQuote(
      {game: 'MTG', setCode: 'NEO', cardNumber: '302', language: 'JP', finish: 'holo'},
      {fetchImpl: fetchMock},
    );
    expect(jpMtg.quote).toBeNull();
    expect(jpMtg.missing_reason).toBe('non_english_unpriced');

    const frPkm = await resolveMarketPriceQuote(
      {game: 'Pokémon', setCode: 'SV01', cardNumber: '100', language: 'FR', finish: 'holo'},
      {fetchImpl: fetchMock},
    );
    expect(frPkm.quote?.source).toBe('tcgdex');
    expect(frPkm.quote?.currency_raw).toBe('EUR');
    expect(frPkm.quote?.amount_raw).toBe(22.4);
  });

  it('supports manual_override and ignores 0 fake fallbacks', async () => {
    seedPricingRouterCacheForTest({
      card_key: 'mtg:lea:001:en:normal',
      source: 'scryfall',
      price_type: 'market',
      amount_raw: 0,
      currency_raw: 'USD',
      condition_basis: 'NM',
      confidence: 'missing',
      fetched_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + PRICING_TTL_MS).toISOString(),
    });

    const override = await resolveMarketPriceQuote({
      game: 'MTG',
      setCode: 'LEA',
      cardNumber: '001',
      manualOverrideAmount: 250,
      manualOverrideCurrency: 'CAD',
    });
    expect(override.quote?.source).toBe('manual_override');
    expect(override.quote?.amount_raw).toBe(250);
    expect(override.quote?.currency_raw).toBe('CAD');
  });
});

export type SupportedCurrency = 'CAD' | 'USD' | 'EUR';

export type FxRatesMap = Record<SupportedCurrency, number>;

export const SUPPORTED_CURRENCIES: SupportedCurrency[] = ['CAD', 'USD', 'EUR'];

export const DEFAULT_FX_RATES: FxRatesMap = {
  USD: 1,
  CAD: 1.38,
  EUR: 0.92,
};

let dailyDefaultFxRates: FxRatesMap = {...DEFAULT_FX_RATES};

export function setDailyFxRates(rates?: Partial<Record<string, number>> | null): void {
  const cad = Number(rates?.CAD);
  const eur = Number(rates?.EUR);
  dailyDefaultFxRates = {
    USD: 1,
    CAD: Number.isFinite(cad) && cad > 0 ? cad : DEFAULT_FX_RATES.CAD,
    EUR: Number.isFinite(eur) && eur > 0 ? eur : DEFAULT_FX_RATES.EUR,
  };
}

export function getDailyFxRates(): FxRatesMap {
  return {...dailyDefaultFxRates};
}

export const DEFAULT_FX_BUFFER_PCT = 2.0;

export const STALE_PRICE_DAYS_THRESHOLD = 7;

export function getMarketPriceAgeDays(
  priceUpdatedAt: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!priceUpdatedAt) {
    return null;
  }
  const ts = new Date(priceUpdatedAt).getTime();
  if (!Number.isFinite(ts)) {
    return null;
  }
  return Math.max(0, Math.floor((nowMs - ts) / (24 * 60 * 60 * 1000)));
}

export function isMarketPriceStale(
  priceUpdatedAt: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  const ageDays = getMarketPriceAgeDays(priceUpdatedAt, nowMs);
  return ageDays !== null && ageDays >= STALE_PRICE_DAYS_THRESHOLD;
}

export function normalizeCurrency(value?: string | null, fallback: SupportedCurrency = 'CAD'): SupportedCurrency {
  const upper = (value ?? '').trim().toUpperCase();
  if (upper === 'CAD' || upper === 'USD' || upper === 'EUR') {
    return upper;
  }
  return fallback;
}

export function normalizeFxRates(rates?: Partial<Record<string, number>> | null): FxRatesMap {
  const cad = Number(rates?.CAD);
  const eur = Number(rates?.EUR);
  return {
    USD: 1,
    CAD: Number.isFinite(cad) && cad > 0 ? cad : dailyDefaultFxRates.CAD,
    EUR: Number.isFinite(eur) && eur > 0 ? eur : dailyDefaultFxRates.EUR,
  };
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Converts an amount between supported currencies using USD as the pivot.
 * - Returns `null` safely when `amount` is `null`, `undefined`, or non-finite.
 * - Never applies `bufferPct` when `fromCurrency === toCurrency`.
 * - Rounds cleanly to 2 decimal places.
 */
export function convertAmount(
  amount: number | null | undefined,
  fromCurrency: SupportedCurrency,
  toCurrency: SupportedCurrency,
  rates: Partial<FxRatesMap> = DEFAULT_FX_RATES,
  bufferPct = 0,
): number | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return null;
  }

  if (fromCurrency === toCurrency) {
    return roundMoney(amount);
  }

  const normalizedRates = normalizeFxRates(rates);
  const fromRate = normalizedRates[fromCurrency] || 1;
  const toRate = normalizedRates[toCurrency] || 1;

  const safeBuffer = Number.isFinite(bufferPct) && bufferPct > 0 ? bufferPct : 0;
  const amountInUsd = fromCurrency === 'USD' ? amount : amount / fromRate;
  const converted = amountInUsd * toRate * (1 + safeBuffer / 100);
  return roundMoney(converted);
}

const FORMATTERS: Record<SupportedCurrency, Intl.NumberFormat> = {
  USD: new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
  CAD: new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
  EUR: new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
};

/**
 * Formats a numeric money value consistently with two decimals (e.g. `CA$42.50`, `$42.50`, `€42.50`).
 * Returns `null` when amount is `null`, `undefined`, or non-finite (never `$0.00`).
 */
export function formatMoney(
  amount: number | null | undefined,
  currency: SupportedCurrency = 'USD',
): string | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return null;
  }
  const safeCurrency = normalizeCurrency(currency, 'USD');
  return FORMATTERS[safeCurrency].format(roundMoney(amount));
}

export function formatMoneyOrDash(
  amount: number | null | undefined,
  currency: SupportedCurrency = 'USD',
): string {
  return formatMoney(amount, currency) ?? '—';
}

export interface OrgCurrencyContext {
  baseCurrency: SupportedCurrency;
  fxBufferPct: number;
  fxRates: FxRatesMap;
}

export function getOrgCurrencyContext(org?: {
  base_currency?: string | null;
  currency?: string | null;
  fx_buffer_pct?: number | null;
  fx_rates_json?: Partial<Record<string, number>> | null;
  fx_updated_at?: string | null;
} | null): OrgCurrencyContext {
  const baseCurrency = normalizeCurrency(org?.base_currency ?? org?.currency, 'CAD');
  const rawBuffer = Number(org?.fx_buffer_pct);
  const fxBufferPct = Number.isFinite(rawBuffer) && rawBuffer >= 0 ? rawBuffer : DEFAULT_FX_BUFFER_PCT;
  // Use daily fx_rates defaults unless the workspace has a manual override
  const hasExplicitNonDefaultRate = Boolean(
    org?.fx_rates_json &&
      ((Number.isFinite(Number(org.fx_rates_json.CAD)) &&
        Number(org.fx_rates_json.CAD) !== DEFAULT_FX_RATES.CAD) ||
        (Number.isFinite(Number(org.fx_rates_json.EUR)) &&
          Number(org.fx_rates_json.EUR) !== DEFAULT_FX_RATES.EUR)),
  );
  const hasManualOverride = Boolean(
    (org?.fx_updated_at && org?.fx_rates_json) || hasExplicitNonDefaultRate,
  );
  const fxRates = hasManualOverride
    ? normalizeFxRates(org?.fx_rates_json)
    : {...dailyDefaultFxRates};
  return {baseCurrency, fxBufferPct, fxRates};
}

/**
 * Returns the original USD market price of an inventory item when available (null if missing).
 */
export function resolveItemMarketPriceUsd(item: {
  market_price_usd?: number | null;
  market_price?: number | null;
  source_currency?: string | null;
}, fxRates: Partial<FxRatesMap> = DEFAULT_FX_RATES): number | null {
  if (
    item.market_price_usd !== null &&
    item.market_price_usd !== undefined &&
    Number.isFinite(item.market_price_usd) &&
    item.market_price_usd > 0
  ) {
    return roundMoney(item.market_price_usd);
  }
  if (
    item.market_price !== null &&
    item.market_price !== undefined &&
    Number.isFinite(item.market_price) &&
    item.market_price > 0
  ) {
    const src = normalizeCurrency(item.source_currency, 'USD');
    if (src === 'USD') {
      return roundMoney(item.market_price);
    }
    return convertAmount(item.market_price, src, 'USD', fxRates, 0);
  }
  return null;
}

/**
 * Returns an item's market value converted into `targetCurrency` alongside its preserved USD reference.
 */
export function getDisplayMarketPrice(
  item: {
    market_price_usd?: number | null;
    market_price?: number | null;
    source_currency?: string | null;
  },
  ctx: OrgCurrencyContext,
  targetCurrency: SupportedCurrency = ctx.baseCurrency,
): {
  amount: number | null;
  formatted: string | null;
  usdReference: number | null;
  usdFormatted: string | null;
  showUsdSubLabel: boolean;
} {
  const usdRef = resolveItemMarketPriceUsd(item, ctx.fxRates);
  if (usdRef === null) {
    return {
      amount: null,
      formatted: null,
      usdReference: null,
      usdFormatted: null,
      showUsdSubLabel: false,
    };
  }
  const converted = convertAmount(usdRef, 'USD', targetCurrency, ctx.fxRates, ctx.fxBufferPct);
  const formatted = formatMoney(converted, targetCurrency);
  const usdFormatted = formatMoney(usdRef, 'USD');
  return {
    amount: converted,
    formatted,
    usdReference: usdRef,
    usdFormatted,
    showUsdSubLabel: targetCurrency !== 'USD' && usdFormatted !== null,
  };
}

export function getCurrencySymbol(currency: SupportedCurrency = 'USD'): string {
  const safe = normalizeCurrency(currency, 'USD');
  if (safe === 'CAD') return 'CA$';
  if (safe === 'EUR') return '€';
  return '$';
}

export function getChannelCurrency(
  platform: string,
  feeConfigs: Array<{platform: string; currency?: string | null}>,
  fallbackCurrency: SupportedCurrency = 'CAD',
): SupportedCurrency {
  const cfg = feeConfigs.find((f) => f.platform === platform);
  return normalizeCurrency(cfg?.currency, fallbackCurrency);
}

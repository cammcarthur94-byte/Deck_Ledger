import {describe, expect, it} from 'vitest';
import {
  convertAmount,
  DEFAULT_FX_RATES,
  formatMoney,
  formatMoneyOrDash,
  getDisplayMarketPrice,
  getOrgCurrencyContext,
} from '@/src/lib/currency';

describe('Multi-Currency & FX Buffer Helper', () => {
  it('converts USD to CAD and EUR via USD pivot with FX buffer and 2-decimal rounding', () => {
    // $100 USD -> CAD at 1.38 with 2% buffer = 100 * 1.38 * 1.02 = 140.76
    expect(convertAmount(100, 'USD', 'CAD', DEFAULT_FX_RATES, 2)).toBe(140.76);
    // $100 USD -> EUR at 0.92 with 0% buffer = 92.00
    expect(convertAmount(100, 'USD', 'EUR', DEFAULT_FX_RATES, 0)).toBe(92);
    // CAD -> EUR pivots through USD
    expect(convertAmount(138, 'CAD', 'EUR', DEFAULT_FX_RATES, 0)).toBe(92);
  });

  it('never double-applies FX buffer on same-currency conversions', () => {
    expect(convertAmount(42.5, 'USD', 'USD', DEFAULT_FX_RATES, 5)).toBe(42.5);
    expect(convertAmount(42.5, 'CAD', 'CAD', DEFAULT_FX_RATES, 5)).toBe(42.5);
    expect(convertAmount(42.5, 'EUR', 'EUR', DEFAULT_FX_RATES, 5)).toBe(42.5);
  });

  it('formats localized money consistently with two decimals and handles null safely', () => {
    expect(formatMoney(42.5, 'USD')).toBe('$42.50');
    expect(formatMoney(42.5, 'CAD')).toBe('CA$42.50');
    expect(formatMoney(42.5, 'EUR')).toBe('€42.50');
    expect(formatMoney(null, 'CAD')).toBeNull();
    expect(formatMoney(undefined, 'USD')).toBeNull();
    expect(formatMoneyOrDash(null, 'USD')).toBe('—');
    expect(convertAmount(null, 'USD', 'CAD', DEFAULT_FX_RATES, 2)).toBeNull();
  });

  it('preserves USD reference price alongside converted base currency display', () => {
    const ctx = getOrgCurrencyContext({
      base_currency: 'CAD',
      fx_buffer_pct: 2,
      fx_rates_json: {USD: 1, CAD: 1.4, EUR: 0.9},
    });
    const display = getDisplayMarketPrice(
      {market_price_usd: 50, market_price: 50, source_currency: 'USD'},
      ctx,
    );
    expect(display.amount).toBe(71.4);
    expect(display.formatted).toBe('CA$71.40');
    expect(display.usdFormatted).toBe('$50.00');
    expect(display.showUsdSubLabel).toBe(true);

    const empty = getDisplayMarketPrice({market_price_usd: null, market_price: null}, ctx);
    expect(empty.amount).toBeNull();
    expect(empty.formatted).toBeNull();
  });
});

import type {Request, Response} from 'express';
import {DEFAULT_FX_RATES, normalizeFxRates, type FxRatesMap} from '../../src/lib/currency';

const FRANKFURTER_USD_URL = 'https://api.frankfurter.app/latest?from=USD&to=CAD,EUR';
const FALLBACK_PUBLIC_USD_URL = 'https://open.er-api.com/v6/latest/USD';

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {Accept: 'application/json'},
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    const parsed = (await response.json()) as Record<string, unknown>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPublicFxRates(
  fallbackRates?: Partial<FxRatesMap> | null,
): Promise<{
  rates: FxRatesMap;
  source: 'frankfurter' | 'open_er_api' | 'fallback';
  updatedAt: string;
}> {
  const fallback = normalizeFxRates(fallbackRates ?? DEFAULT_FX_RATES);
  const now = new Date().toISOString();

  // Primary: ECB reference rates via Frankfurter (zero API key required)
  const primary = await fetchJsonWithTimeout(FRANKFURTER_USD_URL);
  const primaryRates = primary?.rates as Record<string, unknown> | undefined;
  if (primaryRates && Number(primaryRates.CAD) > 0 && Number(primaryRates.EUR) > 0) {
    return {
      rates: {
        USD: 1,
        CAD: Number(Number(primaryRates.CAD).toFixed(4)),
        EUR: Number(Number(primaryRates.EUR).toFixed(4)),
      },
      source: 'frankfurter',
      updatedAt: now,
    };
  }

  // Secondary: open.er-api.com (zero API key required)
  const secondary = await fetchJsonWithTimeout(FALLBACK_PUBLIC_USD_URL);
  const secondaryRates = secondary?.rates as Record<string, unknown> | undefined;
  if (secondaryRates && Number(secondaryRates.CAD) > 0 && Number(secondaryRates.EUR) > 0) {
    return {
      rates: {
        USD: 1,
        CAD: Number(Number(secondaryRates.CAD).toFixed(4)),
        EUR: Number(Number(secondaryRates.EUR).toFixed(4)),
      },
      source: 'open_er_api',
      updatedAt: now,
    };
  }

  return {
    rates: fallback,
    source: 'fallback',
    updatedAt: now,
  };
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const fallback =
    body.fallbackRates && typeof body.fallbackRates === 'object'
      ? (body.fallbackRates as Partial<FxRatesMap>)
      : DEFAULT_FX_RATES;

  const result = await fetchPublicFxRates(fallback);
  res.status(200).json({
    ok: true,
    ...result,
  });
}

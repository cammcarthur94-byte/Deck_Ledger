import {createClient} from '@supabase/supabase-js';

export interface DailyFxRateRow {
  base_currency: string;
  target_currency: string;
  rate: number;
  source: string;
  updated_at: string;
}

export interface SyncFxRatesResult {
  source: string;
  rates: Record<string, number>;
  rowsUpserted: number;
}

const TARGET_CURRENCIES = ['CAD', 'EUR', 'GBP'] as const;

async function fetchFromFrankfurter(fetchImpl: typeof fetch): Promise<{
  source: string;
  rates: Record<string, number>;
}> {
  const res = await fetchImpl(
    `https://api.frankfurter.app/latest?from=USD&to=${TARGET_CURRENCIES.join(',')}`,
    {headers: {Accept: 'application/json'}},
  );
  if (!res.ok) {
    throw new Error(`Frankfurter HTTP ${res.status}`);
  }
  const json = (await res.json()) as {rates?: Record<string, unknown>};
  const rates: Record<string, number> = {};
  for (const code of TARGET_CURRENCIES) {
    const val = Number(json.rates?.[code]);
    if (Number.isFinite(val) && val > 0) {
      rates[code] = Number(val.toFixed(6));
    }
  }
  if (!rates.CAD || !rates.EUR) {
    throw new Error('Frankfurter response missing CAD/EUR rates');
  }
  return {source: 'frankfurter', rates};
}

async function fetchFromOpenErApi(fetchImpl: typeof fetch): Promise<{
  source: string;
  rates: Record<string, number>;
}> {
  const res = await fetchImpl('https://open.er-api.com/v6/latest/USD', {
    headers: {Accept: 'application/json'},
  });
  if (!res.ok) {
    throw new Error(`open.er-api HTTP ${res.status}`);
  }
  const json = (await res.json()) as {rates?: Record<string, unknown>};
  const rates: Record<string, number> = {};
  for (const code of TARGET_CURRENCIES) {
    const val = Number(json.rates?.[code]);
    if (Number.isFinite(val) && val > 0) {
      rates[code] = Number(val.toFixed(6));
    }
  }
  if (!rates.CAD || !rates.EUR) {
    throw new Error('open.er-api response missing CAD/EUR rates');
  }
  return {source: 'open.er-api', rates};
}

export async function syncDailyFxRates(options?: {
  fetchImpl?: typeof fetch;
  dryRun?: boolean;
}): Promise<SyncFxRatesResult> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  let fetched: {source: string; rates: Record<string, number>};
  try {
    fetched = await fetchFromFrankfurter(fetchImpl);
  } catch {
    fetched = await fetchFromOpenErApi(fetchImpl);
  }

  const nowIso = new Date().toISOString();
  const rows: DailyFxRateRow[] = Object.entries(fetched.rates).map(([target, rate]) => ({
    base_currency: 'USD',
    target_currency: target,
    rate,
    source: fetched.source,
    updated_at: nowIso,
  }));

  if (!options?.dryRun) {
    const supabaseUrl =
      process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
    const serviceRoleKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      process.env.SUPABASE_SECRET_KEY?.trim();

    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error(
        'SUPABASE_URL/VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/SUPABASE_SECRET_KEY are required to upsert fx_rates.',
      );
    }

    const client = createClient(supabaseUrl, serviceRoleKey, {
      auth: {persistSession: false, autoRefreshToken: false},
    });
    const {error} = await client
      .from('fx_rates')
      .upsert(rows, {onConflict: 'base_currency,target_currency'});
    if (error) {
      throw new Error(`Failed to upsert fx_rates: ${error.message}`);
    }
  }

  return {
    source: fetched.source,
    rates: fetched.rates,
    rowsUpserted: options?.dryRun ? 0 : rows.length,
  };
}

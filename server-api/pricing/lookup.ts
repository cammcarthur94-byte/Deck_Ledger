import type {Request, Response} from 'express';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {resolveMarketPriceQuote} from '../../src/lib/pricing/router';
import type {PriceLookupInput} from '../../src/lib/pricing/types';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as {
    items?: PriceLookupInput[];
    item?: PriceLookupInput;
  };
  const inputs: PriceLookupInput[] = Array.isArray(body.items)
    ? body.items.slice(0, 25)
    : body.item
      ? [body.item]
      : [];

  if (inputs.length === 0) {
    res.status(400).json({error: 'Provide item or items[] for market price lookup.'});
    return;
  }

  try {
    const supabase = getServiceSupabase();
    const results = await Promise.all(
      inputs.map((input) => resolveMarketPriceQuote(input, {supabase})),
    );
    res.status(200).json({results});
  } catch (err) {
    reportError(err, 'api/pricing/lookup', {count: inputs.length});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Market price lookup failed.',
    });
  }
}

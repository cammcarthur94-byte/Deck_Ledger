import type {Request, Response} from 'express';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {resolveMarketPriceQuote} from '../../src/lib/pricing/router';
import type {PriceLookupInput} from '../../src/lib/pricing/types';
import {
  checkSlidingWindowRateLimit,
  getClientIp,
} from '../../src/lib/security/rateLimiter';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(503).json({error: 'Pricing lookup requires server Supabase configuration.'});
    return;
  }

  const authHeader = req.headers?.authorization;
  const token =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
  if (!token) {
    res.status(401).json({error: 'Missing Authorization Bearer token.'});
    return;
  }

  const {data: userData, error: userErr} = await supabase.auth.getUser(token);
  if (userErr || !userData?.user) {
    res.status(401).json({error: 'Invalid or expired authentication token.'});
    return;
  }

  const rl = checkSlidingWindowRateLimit({
    key: `pricing-lookup:${userData.user.id}:${getClientIp(req)}`,
    maxRequests: 30,
  });
  if (!rl.allowed) {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
    }
    res.status(429).json({error: 'Too many pricing lookup requests. Please slow down.'});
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

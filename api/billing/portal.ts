import type {Request, Response} from 'express';
import {
  authorizeOrgAdminRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {getStripeClient} from './_stripe';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
  const origin =
    typeof req.headers?.origin === 'string' && req.headers.origin.startsWith('http')
      ? req.headers.origin
      : 'http://localhost:3000';
  const returnUrl =
    typeof body.returnUrl === 'string' && body.returnUrl.startsWith('http')
      ? body.returnUrl
      : `${origin}/settings?tab=billing`;

  if (!orgId) {
    res.status(400).json({error: 'orgId is required.'});
    return;
  }

  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(503).json({error: 'Billing portal requires server Supabase configuration.'});
    return;
  }

  const auth = await authorizeOrgAdminRequest({
    supabase,
    authHeader: req.headers?.authorization,
    orgId,
  });
  if (!auth.ok) {
    res.status(auth.status).json({error: auth.error});
    return;
  }

  try {
    const {data, error} = await supabase
      .from('org_billing')
      .select('stripe_customer_id')
      .eq('org_id', orgId)
      .maybeSingle();

    if (error || !(data as {stripe_customer_id?: string} | null)?.stripe_customer_id) {
      res.status(404).json({
        error: 'No Stripe customer found for this shop yet. Subscribe to a plan first.',
      });
      return;
    }

    const stripe = getStripeClient();
    const portal = await stripe.billingPortal.sessions.create({
      customer: (data as {stripe_customer_id: string}).stripe_customer_id,
      return_url: returnUrl,
    });

    res.status(200).json({url: portal.url});
  } catch (err) {
    reportError(err, 'api/billing/portal', {orgId});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Could not open billing portal.',
    });
  }
}

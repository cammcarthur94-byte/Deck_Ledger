import type {Request, Response} from 'express';
import type {BillingInterval, BillingPlanId} from '../../src/lib/billing/plans';
import {
  authorizeOrgAdminRequest,
  getServiceSupabase,
} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {getStripeClient, resolveStripePriceId, type CheckoutPurchaseType} from './_stripe';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
  const purchaseType: CheckoutPurchaseType =
    body.purchaseType === 'inventory_pack_50k'
      ? 'inventory_pack_50k'
      : body.purchaseType === 'scan_pack_1000'
        ? 'scan_pack_1000'
        : body.purchaseType === 'scan_pack_250'
          ? 'scan_pack_250'
          : 'subscription';
  const isScanPack = purchaseType === 'scan_pack_250' || purchaseType === 'scan_pack_1000';
  const isInventoryPack = purchaseType === 'inventory_pack_50k';
  const quantity = isInventoryPack
    ? Math.max(1, Math.min(20, Math.floor(Number(body.quantity) || 1)))
    : 1;
  const planId = (typeof body.planId === 'string' ? body.planId : 'shop_pro') as BillingPlanId;
  const interval: BillingInterval = body.interval === 'annual' ? 'annual' : 'monthly';
  const origin =
    typeof req.headers?.origin === 'string' && req.headers.origin.startsWith('http')
      ? req.headers.origin
      : 'http://localhost:3000';
  const successUrl =
    typeof body.successUrl === 'string' && body.successUrl.startsWith('http')
      ? body.successUrl
      : `${origin}/settings?tab=billing&checkout=success`;
  const cancelUrl =
    typeof body.cancelUrl === 'string' && body.cancelUrl.startsWith('http')
      ? body.cancelUrl
      : `${origin}/pricing?checkout=canceled`;

  if (!orgId) {
    res.status(400).json({error: 'orgId is required.'});
    return;
  }

  const supabase = getServiceSupabase();
  if (supabase) {
    const auth = await authorizeOrgAdminRequest({
      supabase,
      authHeader: req.headers?.authorization,
      orgId,
    });
    if (!auth.ok) {
      res.status(auth.status).json({error: auth.error});
      return;
    }
  }

  try {
    const stripe = getStripeClient();
    const priceId = resolveStripePriceId({purchaseType, planId, interval});

    let customerId: string | undefined;
    if (supabase) {
      const {data} = await supabase
        .from('org_billing')
        .select('stripe_customer_id')
        .eq('org_id', orgId)
        .maybeSingle();
      if (data && typeof (data as {stripe_customer_id?: string}).stripe_customer_id === 'string') {
        customerId = (data as {stripe_customer_id: string}).stripe_customer_id;
      }
    }

    const session = await stripe.checkout.sessions.create({
      mode: isScanPack ? 'payment' : 'subscription',
      customer: customerId,
      line_items: [{price: priceId, quantity}],
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: {
        org_id: orgId,
        plan_id: isScanPack || isInventoryPack ? purchaseType : planId,
        purchase_type: purchaseType,
        ...(isInventoryPack ? {inventory_pack_qty: String(quantity)} : {}),
        interval,
      },
      ...(!isScanPack
        ? {
            subscription_data: {
              metadata: {
                org_id: orgId,
                purchase_type: purchaseType,
                ...(isInventoryPack
                  ? {inventory_pack_qty: String(quantity)}
                  : {plan_id: planId}),
                interval,
              },
            },
          }
        : {}),
    });

    res.status(200).json({url: session.url, sessionId: session.id});
  } catch (err) {
    reportError(err, 'api/billing/checkout', {orgId, purchaseType, planId});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Could not start Stripe Checkout session.',
    });
  }
}

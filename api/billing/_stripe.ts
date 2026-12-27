import Stripe from 'stripe';
import {
  STRIPE_PRICE_ENV_KEYS,
  type BillingInterval,
  type BillingPlanId,
} from '../../src/lib/billing/plans';

let cachedStripe: Stripe | null = null;

export function getStripeClient(): Stripe {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error('Server billing is not configured: missing STRIPE_SECRET_KEY.');
  }
  if (!cachedStripe) {
    cachedStripe = new Stripe(secretKey);
  }
  return cachedStripe;
}

export function getStripeWebhookSecret(): string {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new Error('Server billing is not configured: missing STRIPE_WEBHOOK_SECRET.');
  }
  return secret;
}

export function resolveStripePriceId(params: {
  purchaseType: 'subscription' | 'scan_pack_250' | 'scan_pack_1000';
  planId?: BillingPlanId;
  interval?: BillingInterval;
}): string {
  if (params.purchaseType === 'scan_pack_250' || params.purchaseType === 'scan_pack_1000') {
    const envName = STRIPE_PRICE_ENV_KEYS[params.purchaseType];
    const priceId = process.env[envName]?.trim();
    if (!priceId) {
      throw new Error(`Missing server Stripe price configuration: ${envName}.`);
    }
    return priceId;
  }

  const planId = params.planId;
  const interval = params.interval ?? 'monthly';
  if (planId !== 'starter' && planId !== 'shop_pro' && planId !== 'scale') {
    throw new Error('Invalid paid subscription plan selected.');
  }
  const envName = STRIPE_PRICE_ENV_KEYS[planId][interval];
  const priceId = process.env[envName]?.trim();
  if (!priceId) {
    throw new Error(`Missing server Stripe price configuration: ${envName}.`);
  }
  return priceId;
}

import type {Request, Response} from 'express';
import {createRawPostWebhookHandler} from '../_vercelRawWebhook';
import {
  processStripeWebhookEvent,
  type StripeWebhookEventLike,
} from '../../src/lib/billing/serverQuota';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';
import {getStripeClient, getStripeWebhookSecret} from './_stripe';

export const config = {
  api: {
    bodyParser: false,
  },
};

async function readRawBody(req: Request): Promise<Buffer> {
  const rawProp = (req as {rawBody?: unknown}).rawBody;
  if (Buffer.isBuffer(rawProp)) {
    return rawProp;
  }
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return Buffer.from(req.body, 'utf8');
  }
  if (req.body && typeof req.body === 'object') {
    throw new Error('Raw request body unavailable; ensure bodyParser is disabled.');
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer | string>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length > 0) {
    return Buffer.concat(chunks);
  }
  return Buffer.alloc(0);
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const signature = req.headers?.['stripe-signature'];
  if (typeof signature !== 'string' || !signature.trim()) {
    res.status(400).json({error: 'Missing stripe-signature header.'});
    return;
  }

  let event: StripeWebhookEventLike;
  try {
    const stripe = getStripeClient();
    const webhookSecret = getStripeWebhookSecret();
    const rawBody = await readRawBody(req);
    event = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      webhookSecret,
    ) as unknown as StripeWebhookEventLike;
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Invalid Stripe webhook signature.',
    });
    return;
  }

  try {
    const supabase = getServiceSupabase();
    const result = await processStripeWebhookEvent({event, supabase});
    res.status(200).json({received: true, ...result});
  } catch (err) {
    reportError(err, 'api/billing/webhook', {eventId: event.id, eventType: event.type});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to process Stripe webhook.',
    });
  }
}

export const POST = createRawPostWebhookHandler(handler);

import type {Request, Response} from 'express';
import {
  decryptSecret,
  verifyEbayHmac,
  verifyHmacSha256,
  verifyShopifyHmac,
  verifySquareHmac,
  verifyWixHmac,
} from '@/src/lib/marketplaces/crypto';
import {
  resolveMarketplaceAdapter,
  type ServerConnectionRecord,
} from '@/src/lib/marketplaces/factory';
import {getServiceSupabase} from '@/src/lib/marketplaces/serverClient';
import {buildCrossChannelSyncJobs} from '@/src/lib/marketplaces/syncQueue';
import {resolveOrderShippingFields} from '@/src/lib/orders/shippingCost';
import type {MarketplaceConnectionSafe, MarketplaceListing, MarketplacePlatform, OrderPlatform} from '@/src/types/domain';

export async function readExactRawBody(req: Request): Promise<Buffer> {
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
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length > 0) {
    return Buffer.concat(chunks);
  }
  return Buffer.alloc(0);
}

const HEADER_NAME_BY_PLATFORM: Record<MarketplacePlatform, string[]> = {
  shopify: ['x-shopify-hmac-sha256', 'x-deckledger-signature'],
  square: ['x-square-hmacsha256-signature', 'x-deckledger-signature'],
  wix: ['x-wix-signature', 'x-deckledger-signature'],
  ebay: ['x-ebay-signature', 'x-deckledger-signature'],
  mana_pool: ['x-manapool-signature', 'x-deckledger-signature'],
  woocommerce: ['x-wc-webhook-signature', 'x-deckledger-signature'],
  tcgplayer: ['x-tcgplayer-signature', 'x-deckledger-signature'],
  cardmarket: ['x-cardmarket-signature', 'x-deckledger-signature'],
};

const ENV_WEBHOOK_SECRET_BY_PLATFORM: Record<MarketplacePlatform, string> = {
  shopify: 'SHOPIFY_WEBHOOK_SECRET',
  square: 'SQUARE_WEBHOOK_SIGNATURE_KEY',
  wix: 'WIX_WEBHOOK_SECRET',
  ebay: 'EBAY_WEBHOOK_SECRET',
  mana_pool: 'MANAPOOL_WEBHOOK_SECRET',
  woocommerce: 'WOOCOMMERCE_WEBHOOK_SECRET',
  tcgplayer: 'TCGPLAYER_WEBHOOK_SECRET',
  cardmarket: 'CARDMARKET_WEBHOOK_SECRET',
};

function getHeader(req: Request, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = req.headers[key] ?? req.headers[key.toLowerCase()];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
    if (Array.isArray(val) && val[0]?.trim()) {
      return val[0].trim();
    }
  }
  return undefined;
}

export interface WebhookSignatureVerificationResult {
  ok: boolean;
  status?: 401 | 501;
  reason?: string;
}

export function verifyPlatformWebhookSignature(params: {
  platform: MarketplacePlatform;
  rawBody: Buffer;
  secret: string;
  signature: string | undefined;
  notificationUrl?: string;
}): WebhookSignatureVerificationResult {
  if (
    params.platform === 'mana_pool' ||
    params.platform === 'tcgplayer' ||
    params.platform === 'cardmarket'
  ) {
    return {
      ok: false,
      status: 501,
      reason: 'webhook_verifier_not_configured',
    };
  }

  if (params.platform === 'woocommerce') {
    if (!params.secret) {
      return {
        ok: false,
        status: 501,
        reason: 'webhook_verifier_not_configured',
      };
    }
    if (!params.signature) {
      return {ok: false, status: 401, reason: 'missing_signature'};
    }
    const valid = verifyHmacSha256({
      rawBody: params.rawBody,
      secret: params.secret,
      signature: params.signature,
      encoding: 'base64',
    });
    return valid ? {ok: true} : {ok: false, status: 401, reason: 'invalid_signature'};
  }

  if (!params.secret || !params.signature) {
    return {ok: false, status: 401, reason: 'missing_signature_or_secret'};
  }
  if (params.platform === 'shopify') {
    return verifyShopifyHmac(params.rawBody, params.secret, params.signature)
      ? {ok: true}
      : {ok: false, status: 401, reason: 'invalid_signature'};
  }
  if (params.platform === 'square') {
    return verifySquareHmac(
      params.rawBody,
      params.secret,
      params.signature,
      params.notificationUrl || '',
    )
      ? {ok: true}
      : {ok: false, status: 401, reason: 'invalid_signature'};
  }
  if (params.platform === 'wix') {
    return verifyWixHmac(params.rawBody, params.secret, params.signature)
      ? {ok: true}
      : {ok: false, status: 401, reason: 'invalid_signature'};
  }
  if (params.platform === 'ebay') {
    return verifyEbayHmac(params.rawBody, params.secret, params.signature)
      ? {ok: true}
      : {ok: false, status: 401, reason: 'invalid_signature'};
  }
  return {ok: false, status: 501, reason: 'webhook_verifier_not_configured'};
}

export async function handleMarketplaceOrderWebhook(
  platform: MarketplacePlatform,
  req: Request,
  res: Response,
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  let rawBody: Buffer;
  try {
    rawBody = await readExactRawBody(req);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Raw request body unavailable.',
    });
    return;
  }
  if (rawBody.length === 0) {
    res.status(400).json({error: 'Empty webhook body.'});
    return;
  }

  const signature = getHeader(req, HEADER_NAME_BY_PLATFORM[platform]);
  const supabase = getServiceSupabase();

  let connection: ServerConnectionRecord | null = null;
  const shopDomainHeader = getHeader(req, ['x-shopify-shop-domain', 'x-deckledger-org-id']);

  if (supabase && shopDomainHeader) {
    const query = shopDomainHeader.includes('-')
      ? supabase
          .from('marketplace_connections')
          .select('*')
          .eq('org_id', shopDomainHeader)
          .eq('platform', platform)
          .maybeSingle()
      : supabase
          .from('marketplace_connections')
          .select('*')
          .eq('external_store_id', shopDomainHeader)
          .eq('platform', platform)
          .maybeSingle();
    const {data} = await query;
    connection = (data as ServerConnectionRecord | null) ?? null;
  }

  let webhookSecret = '';
  if (connection?.encrypted_webhook_secret) {
    try {
      webhookSecret = decryptSecret(connection.encrypted_webhook_secret);
    } catch {
      webhookSecret = '';
    }
  }
  if (!webhookSecret) {
    webhookSecret = process.env[ENV_WEBHOOK_SECRET_BY_PLATFORM[platform]]?.trim() || '';
  }

  const notificationUrl = `${process.env.APP_URL || process.env.VITE_APP_URL || ''}/api/webhooks/${platform}/orders`;
  const sigCheck = verifyPlatformWebhookSignature({
    platform,
    rawBody,
    secret: webhookSecret,
    signature,
    notificationUrl,
  });

  if (!sigCheck.ok) {
    res.status(sigCheck.status ?? 401).json({
      error:
        sigCheck.reason === 'webhook_verifier_not_configured'
          ? `${platform} webhook verifier is not configured.`
          : `Invalid or missing ${platform} webhook HMAC signature.`,
      reason: sigCheck.reason,
    });
    return;
  }

  const {adapter} = resolveMarketplaceAdapter(connection);
  const headersObj = Object.fromEntries(
    Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v]),
  );
  const parsed = adapter.parseOrderWebhook(rawBody, headersObj);
  if (!parsed) {
    res.status(400).json({error: 'Unable to parse marketplace order webhook payload.'});
    return;
  }

  if (!supabase || !connection) {
    res.status(200).json({
      ok: true,
      mode: 'simulated',
      externalOrderId: parsed.externalOrderId,
      externalEventId: parsed.externalEventId,
      itemsParsed: parsed.items.length,
    });
    return;
  }

  // Idempotent insert into marketplace_webhook_events
  const {error: eventErr} = await supabase.from('marketplace_webhook_events').insert({
    org_id: connection.org_id,
    platform,
    external_event_id: parsed.externalEventId,
    event_type: parsed.eventType,
    payload: JSON.parse(rawBody.toString('utf8')),
    processing_status: 'received',
  });

  if (eventErr) {
    if (eventErr.code === '23505') {
      res.status(200).json({
        ok: true,
        duplicate: true,
        externalEventId: parsed.externalEventId,
      });
      return;
    }
    res.status(500).json({error: `Failed to record webhook event: ${eventErr.message}`});
    return;
  }

  // Resolve order line SKUs to inventory_items
  const skus = parsed.items.map((i) => i.sku).filter(Boolean);
  const {data: invRows} = await supabase
    .from('inventory_items')
    .select('id, sku, quantity')
    .eq('org_id', connection.org_id)
    .is('deleted_at', null)
    .in('sku', skus.length > 0 ? skus : ['__none__']);

  const invBySku = new Map<string, {id: string; sku: string; quantity: number}>();
  for (const row of (invRows ?? []) as Array<{id: string; sku: string; quantity: number}>) {
    invBySku.set(row.sku, row);
  }

  const rpcItems = parsed.items
    .map((line) => {
      const inv = invBySku.get(line.sku);
      if (!inv) {
        return null;
      }
      return {
        inventory_item_id: inv.id,
        quantity: line.quantity,
        unit_price: line.unitPrice,
      };
    })
    .filter((item): item is {inventory_item_id: string; quantity: number; unit_price: number} => item !== null);

  if (rpcItems.length > 0) {
    const {error: rpcErr} = await supabase.rpc('process_marketplace_order', {
      p_org_id: connection.org_id,
      p_platform: platform,
      p_external_order_id: parsed.externalOrderId,
      p_buyer_name: parsed.buyerName,
      p_subtotal: parsed.subtotal,
      p_shipping_amount: parsed.shippingAmount,
      p_fee_amount: parsed.feeAmount,
      p_total_amount: parsed.totalAmount,
      p_items: rpcItems,
    });

    if (rpcErr) {
      await supabase
        .from('marketplace_webhook_events')
        .update({processing_status: 'failed', error_message: rpcErr.message})
        .eq('platform', platform)
        .eq('external_event_id', parsed.externalEventId);
      res.status(409).json({error: rpcErr.message});
      return;
    }

    const totalItemCount = parsed.items.reduce((sum, i) => sum + Math.max(1, i.quantity), 0);
    const orderPlatform: OrderPlatform =
      platform === 'ebay' ||
      platform === 'shopify' ||
      platform === 'wix' ||
      platform === 'square' ||
      platform === 'mana_pool' ||
      platform === 'woocommerce' ||
      platform === 'tcgplayer' ||
      platform === 'cardmarket'
        ? platform
        : 'manual';
    const shippingFields = resolveOrderShippingFields({
      platform: orderPlatform,
      shippingCharged: parsed.shippingAmount,
      apiActualShippingCost: parsed.shippingCost ?? null,
      subtotal: parsed.subtotal,
      itemCount: totalItemCount,
      currency: parsed.currency ?? 'USD',
    });
    await supabase
      .from('orders')
      .update({
        shipping_charged: shippingFields.shipping_charged,
        shipping_cost: shippingFields.shipping_cost,
        shipping_currency: shippingFields.shipping_currency,
        shipping_cost_source: shippingFields.shipping_cost_source,
      })
      .eq('org_id', connection.org_id)
      .eq('platform', platform)
      .eq('external_order_id', parsed.externalOrderId);

    // Enqueue atomic anti-oversell stock sync across all other connected channels
    const [{data: connsData}, {data: lstData}, {data: updatedInvData}] = await Promise.all([
      supabase
        .from('marketplace_connections_safe')
        .select('*')
        .eq('org_id', connection.org_id),
      supabase
        .from('marketplace_listings')
        .select('*')
        .eq('org_id', connection.org_id)
        .in(
          'inventory_item_id',
          rpcItems.map((r) => r.inventory_item_id),
        ),
      supabase
        .from('inventory_items')
        .select('id, sku, quantity')
        .eq('org_id', connection.org_id)
        .in(
          'id',
          rpcItems.map((r) => r.inventory_item_id),
        ),
    ]);

    const conns = (connsData ?? []) as MarketplaceConnectionSafe[];
    const listings = (lstData ?? []) as MarketplaceListing[];
    const updatedItems = (updatedInvData ?? []) as Array<{id: string; sku: string; quantity: number}>;

    const queueJobs = updatedItems.flatMap((inv) =>
      buildCrossChannelSyncJobs({
        orgId: connection.org_id,
        inventoryItemId: inv.id,
        sku: inv.sku,
        newQuantity: inv.quantity,
        connections: conns,
        listings,
        excludePlatform: platform,
      }),
    );

    if (queueJobs.length > 0) {
      await supabase.from('marketplace_sync_queue').insert(queueJobs);
      const appUrl = (process.env.APP_URL || process.env.VITE_APP_URL || '').replace(/\/+$/, '');
      const cronSecret = process.env.CRON_SECRET?.trim();
      if (appUrl && cronSecret) {
        void fetch(`${appUrl}/api/marketplaces/sync-worker`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cronSecret}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({orgId: connection.org_id}),
        }).catch(() => {});
      }
    }
  }

  await supabase
    .from('marketplace_webhook_events')
    .update({processing_status: 'processed', processed_at: new Date().toISOString()})
    .eq('platform', platform)
    .eq('external_event_id', parsed.externalEventId);

  res.status(200).json({
    ok: true,
    externalOrderId: parsed.externalOrderId,
    externalEventId: parsed.externalEventId,
    itemsSynced: rpcItems.length,
  });
}

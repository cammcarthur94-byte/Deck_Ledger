import type {Request, Response} from 'express';
import billingCheckoutHandler from '../server-api/billing/checkout';
import billingPortalHandler from '../server-api/billing/portal';
import billingWebhookHandler from '../server-api/billing/webhook';
import cronSyncTcgcsvHandler from '../server-api/cron/sync-tcgcsv';
import currencyRatesHandler from '../server-api/currency/rates';
import healthHandler from '../server-api/health';
import marketplaceOAuthCallbackHandler from '../server-api/marketplaces/oauth/callback';
import marketplaceOAuthConnectHandler from '../server-api/marketplaces/oauth/connect';
import marketplaceSyncWorkerHandler from '../server-api/marketplaces/sync-worker';
import marketplaceVerifyHandler from '../server-api/marketplaces/verify';
import mobileScanSubmitHandler from '../server-api/mobile-scan/submit';
import orgMembersHandler from '../server-api/org/members';
import pricingLookupHandler from '../server-api/pricing/lookup';
import scanHandler from '../server-api/scan';
import scansBatchHandler from '../server-api/scans/batch';
import scansPairHandler from '../server-api/scans/pair';
import scansUploadHandler from '../server-api/scans/upload';
import sorterScanHandler from '../server-api/sorter/scan';
import ebayWebhookHandler from '../server-api/webhooks/ebay/orders';
import shopifyWebhookHandler from '../server-api/webhooks/shopify/orders';
import squareWebhookHandler from '../server-api/webhooks/square/orders';
import wixWebhookHandler from '../server-api/webhooks/wix/orders';

export const config = {
  api: {
    bodyParser: true,
  },
};

const ROUTE_TABLE: Record<string, (req: Request, res: Response) => Promise<void> | void> = {
  '/api/health': healthHandler,
  '/api/scan': scanHandler,
  '/api/scans/pair': scansPairHandler,
  '/api/scans/batch': scansBatchHandler,
  '/api/scans/upload': scansUploadHandler,
  '/api/mobile-scan/submit': mobileScanSubmitHandler,
  '/api/sorter/scan': sorterScanHandler,
  '/api/pricing/lookup': pricingLookupHandler,
  '/api/currency/rates': currencyRatesHandler,
  '/api/cron/sync-tcgcsv': cronSyncTcgcsvHandler,
  '/api/org/members': orgMembersHandler,
  '/api/billing/checkout': billingCheckoutHandler,
  '/api/billing/portal': billingPortalHandler,
  '/api/billing/webhook': billingWebhookHandler,
  '/api/marketplaces/verify': marketplaceVerifyHandler,
  '/api/marketplaces/sync-worker': marketplaceSyncWorkerHandler,
  '/api/marketplaces/oauth/connect': marketplaceOAuthConnectHandler,
  '/api/marketplaces/oauth/callback': marketplaceOAuthCallbackHandler,
  '/api/webhooks/shopify/orders': shopifyWebhookHandler,
  '/api/webhooks/square/orders': squareWebhookHandler,
  '/api/webhooks/wix/orders': wixWebhookHandler,
  '/api/webhooks/ebay/orders': ebayWebhookHandler,
};

export default async function handler(req: Request, res: Response) {
  const rawUrl = req.url ?? '/';
  const pathname = rawUrl.split('?')[0].replace(/\/+$/, '') || '/';
  const target = ROUTE_TABLE[pathname];
  if (!target) {
    res.status(404).json({error: `API route not found: ${pathname}`});
    return;
  }
  await target(req, res);
}

import type {Request, Response} from 'express';
import billingCheckoutHandler from './billing/checkout';
import billingPortalHandler from './billing/portal';
import billingWebhookHandler from './billing/webhook';
import cronSyncTcgcsvHandler from './cron/sync-tcgcsv';
import csvImportLocationsHandler from './csv/import-locations';
import csvImportSalesHandler from './csv/import-sales';
import csvRollbackImportHandler from './csv/rollback-import';
import currencyRatesHandler from './currency/rates';
import healthHandler from './health';
import inventoryImportCommitHandler from './inventory/import-commit';
import inventoryImportMatchHandler from './inventory/import-match';
import inventoryLotBreakUpHandler from './inventory/lot-break-up';
import inventoryLotImageProxyHandler from './inventory/lots-image-proxy';
import inventoryLotsHandler from './inventory/lots';
import marketplaceConnectCredentialsHandler from './marketplaces/connect-credentials';
import marketplaceEbayPoliciesHandler from './marketplaces/ebay/policies';
import marketplaceListingImageHandler from './marketplaces/listing-image';
import marketplaceOAuthCallbackHandler from './marketplaces/oauth/callback';
import marketplaceOAuthConnectHandler from './marketplaces/oauth/connect';
import marketplaceSyncWorkerHandler from './marketplaces/sync-worker';
import marketplaceVerifyHandler from './marketplaces/verify';
import mobileScanSubmitHandler from './mobile-scan/submit';
import orgMembersHandler from './org/members';
import pricingLookupHandler from './pricing/lookup';
import repricingEvaluateHandler from './repricing/evaluate';
import scanHandler from './scan';
import scanCorrectionsExportHandler from './scan-corrections/export';
import scansBatchHandler from './scans/batch';
import scansItemHandler from './scans/item';
import scansPairHandler from './scans/pair';
import scansUploadHandler from './scans/upload';
import sorterScanHandler from './sorter/scan';
import ebayWebhookHandler from './webhooks/ebay/orders';
import shopifyWebhookHandler from './webhooks/shopify/orders';
import squareWebhookHandler from './webhooks/square/orders';
import wixWebhookHandler from './webhooks/wix/orders';

const ROUTE_TABLE: Record<string, (req: Request, res: Response) => Promise<void> | void> = {
  '/api/health': healthHandler,
  '/api/inventory/import-match': inventoryImportMatchHandler,
  '/api/inventory/import-commit': inventoryImportCommitHandler,
  '/api/inventory/lots': inventoryLotsHandler,
  '/api/inventory/lots/image-proxy': inventoryLotImageProxyHandler,
  '/api/csv/import-sales': csvImportSalesHandler,
  '/api/csv/import-locations': csvImportLocationsHandler,
  '/api/csv/rollback-import': csvRollbackImportHandler,
  '/api/scan': scanHandler,
  '/api/scan-corrections/export': scanCorrectionsExportHandler,
  '/api/scans/pair': scansPairHandler,
  '/api/scans/batch': scansBatchHandler,
  '/api/scans/item': scansItemHandler,
  '/api/scans/upload': scansUploadHandler,
  '/api/mobile-scan/submit': mobileScanSubmitHandler,
  '/api/sorter/scan': sorterScanHandler,
  '/api/pricing/lookup': pricingLookupHandler,
  '/api/repricing/evaluate': repricingEvaluateHandler,
  '/api/currency/rates': currencyRatesHandler,
  '/api/cron/sync-tcgcsv': cronSyncTcgcsvHandler,
  '/api/org/members': orgMembersHandler,
  '/api/billing/checkout': billingCheckoutHandler,
  '/api/billing/portal': billingPortalHandler,
  '/api/billing/webhook': billingWebhookHandler,
  '/api/marketplaces/verify': marketplaceVerifyHandler,
  '/api/marketplaces/ebay/policies': marketplaceEbayPoliciesHandler,
  '/api/marketplaces/connect-credentials': marketplaceConnectCredentialsHandler,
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
  const urlObj = new URL(rawUrl, 'http://localhost');
  const queryPath =
    typeof req.query?.__path === 'string' && req.query.__path.trim()
      ? `/api/${req.query.__path.replace(/^\/+/, '')}`
      : null;
  const pathname = (queryPath ?? urlObj.pathname).replace(/\/+$/, '') || '/';
  const target = ROUTE_TABLE[pathname];
  if (!target) {
    const platformConnectMatch = pathname.match(
      /^\/api\/marketplaces\/(shopify|ebay|square|wix)\/connect$/,
    );
    if (platformConnectMatch) {
      req.query = {
        ...(req.query ?? {}),
        platform: platformConnectMatch[1],
      } as Request['query'];
      await marketplaceOAuthConnectHandler(req, res);
      return;
    }
    const lotBreakUpMatch = pathname.match(
      /^\/api\/inventory\/lots\/([0-9a-fA-F-]{36})\/break-up$/,
    );
    if (lotBreakUpMatch) {
      req.query = {
        ...(req.query ?? {}),
        lotItemId: lotBreakUpMatch[1],
      } as Request['query'];
      await inventoryLotBreakUpHandler(req, res);
      return;
    }
    const imagePrefix = '/api/listing-image/';
    const imageId = pathname.startsWith(imagePrefix) ? pathname.slice(imagePrefix.length) : '';
    const listingImageMatch = /^[0-9a-fA-F-]{36}$/.test(imageId) ? [pathname, imageId] : null;
    if (listingImageMatch) {
      req.query = {
        ...(req.query ?? {}),
        itemId: listingImageMatch[1],
      } as Request['query'];
      await marketplaceListingImageHandler(req, res);
      return;
    }
    res.status(404).json({error: `API route not found: ${pathname}`});
    return;
  }
  await target(req, res);
}

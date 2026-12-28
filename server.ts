import dotenv from 'dotenv';
import 'dotenv/config';
dotenv.config({path: '.env.local', override: false});
import express from 'express';
import path from 'path';
import {fileURLToPath} from 'url';
import billingCheckoutHandler from './server-api/billing/checkout';
import billingPortalHandler from './server-api/billing/portal';
import billingWebhookHandler from './server-api/billing/webhook';
import cronSyncTcgcsvHandler from './server-api/cron/sync-tcgcsv';
import currencyRatesHandler from './server-api/currency/rates';
import healthHandler from './server-api/health';
import marketplaceConnectCredentialsHandler from './server-api/marketplaces/connect-credentials';
import marketplaceEbayPoliciesHandler from './server-api/marketplaces/ebay/policies';
import marketplaceOAuthCallbackHandler from './server-api/marketplaces/oauth/callback';
import marketplaceOAuthConnectHandler from './server-api/marketplaces/oauth/connect';
import marketplaceSyncWorkerHandler from './server-api/marketplaces/sync-worker';
import marketplaceVerifyHandler from './server-api/marketplaces/verify';
import mobileScanSubmitHandler from './server-api/mobile-scan/submit';
import orgMembersHandler from './server-api/org/members';
import scanHandler from './server-api/scan';
import scanCorrectionsExportHandler from './server-api/scan-corrections/export';
import scansBatchHandler from './server-api/scans/batch';
import scansPairHandler from './server-api/scans/pair';
import scansUploadHandler from './server-api/scans/upload';
import sorterScanHandler from './server-api/sorter/scan';
import ebayWebhookHandler from './server-api/webhooks/ebay/orders';
import shopifyWebhookHandler from './server-api/webhooks/shopify/orders';
import squareWebhookHandler from './server-api/webhooks/square/orders';
import wixWebhookHandler from './server-api/webhooks/wix/orders';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);

  app.set('trust proxy', 1);

  // Exact raw body preserved BEFORE express.json() for constant-time HMAC verification
  app.use('/api/webhooks', express.raw({type: '*/*', limit: '2mb'}));
  app.use('/api/billing/webhook', express.raw({type: '*/*', limit: '2mb'}));
  app.use(express.json({limit: '6mb'}));

  app.all('/api/health', (req, res) => {
    void healthHandler(req, res);
  });

  app.post('/api/billing/checkout', (req, res) => {
    void billingCheckoutHandler(req, res);
  });

  app.post('/api/billing/portal', (req, res) => {
    void billingPortalHandler(req, res);
  });

  app.post('/api/billing/webhook', (req, res) => {
    void billingWebhookHandler(req, res);
  });

  app.post('/api/org/members', (req, res) => {
    void orgMembersHandler(req, res);
  });

  app.all('/api/scans/pair', (req, res) => {
    void scansPairHandler(req, res);
  });

  app.get('/api/scans/batch', (req, res) => {
    void scansBatchHandler(req, res);
  });

  app.post('/api/scans/upload', (req, res) => {
    void scansUploadHandler(req, res);
  });

  app.post('/api/scan', (req, res) => {
    void scanHandler(req, res);
  });

  app.get('/api/scan-corrections/export', (req, res) => {
    void scanCorrectionsExportHandler(req, res);
  });

  app.post('/api/sorter/scan', (req, res) => {
    void sorterScanHandler(req, res);
  });

  app.all('/api/currency/rates', (req, res) => {
    void currencyRatesHandler(req, res);
  });

  app.all('/api/cron/sync-tcgcsv', (req, res) => {
    void cronSyncTcgcsvHandler(req, res);
  });

  app.post('/api/mobile-scan/submit', (req, res) => {
    void mobileScanSubmitHandler(req, res);
  });

  app.post('/api/webhooks/shopify/orders', (req, res) => {
    void shopifyWebhookHandler(req, res);
  });
  app.post('/api/webhooks/square/orders', (req, res) => {
    void squareWebhookHandler(req, res);
  });
  app.post('/api/webhooks/wix/orders', (req, res) => {
    void wixWebhookHandler(req, res);
  });
  app.post('/api/webhooks/ebay/orders', (req, res) => {
    void ebayWebhookHandler(req, res);
  });

  app.post('/api/marketplaces/verify', (req, res) => {
    void marketplaceVerifyHandler(req, res);
  });
  app.post('/api/marketplaces/ebay/policies', (req, res) => {
    void marketplaceEbayPoliciesHandler(req, res);
  });
  app.post('/api/marketplaces/connect-credentials', (req, res) => {
    void marketplaceConnectCredentialsHandler(req, res);
  });
  app.post('/api/marketplaces/sync-worker', (req, res) => {
    void marketplaceSyncWorkerHandler(req, res);
  });
  app.all('/api/marketplaces/oauth/connect', (req, res) => {
    void marketplaceOAuthConnectHandler(req, res);
  });
  app.get('/api/marketplaces/oauth/callback', (req, res) => {
    void marketplaceOAuthCallbackHandler(req, res);
  });

  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`DeckLedger server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();

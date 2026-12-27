import type {Request, Response} from 'express';
import {handleMarketplaceOrderWebhook} from '../../../src/lib/marketplaces/webhookHandler';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req: Request, res: Response) {
  await handleMarketplaceOrderWebhook('shopify', req, res);
}

import type {Request, Response} from 'express';
import {createRawPostWebhookHandler} from '../../_vercelRawWebhook';
import {handleMarketplaceOrderWebhook} from '../../../src/lib/marketplaces/webhookHandler';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req: Request, res: Response) {
  await handleMarketplaceOrderWebhook('shopify', req, res);
}

export const POST = createRawPostWebhookHandler(handler);

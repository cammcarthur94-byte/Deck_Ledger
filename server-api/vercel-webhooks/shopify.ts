import {createRawPostWebhookHandler} from '../_vercelRawWebhook';
import handler from '../webhooks/shopify/orders';

export const POST = createRawPostWebhookHandler(handler);

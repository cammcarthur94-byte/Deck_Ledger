import {createRawPostWebhookHandler} from '../_vercelRawWebhook';
import handler from '../webhooks/ebay/orders';

export const POST = createRawPostWebhookHandler(handler);

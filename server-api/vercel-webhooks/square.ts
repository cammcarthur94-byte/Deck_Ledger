import {createRawPostWebhookHandler} from '../_vercelRawWebhook';
import handler from '../webhooks/square/orders';

export const POST = createRawPostWebhookHandler(handler);

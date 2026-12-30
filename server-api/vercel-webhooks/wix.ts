import {createRawPostWebhookHandler} from '../_vercelRawWebhook';
import handler from '../webhooks/wix/orders';

export const POST = createRawPostWebhookHandler(handler);

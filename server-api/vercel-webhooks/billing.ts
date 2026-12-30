import {createRawPostWebhookHandler} from '../_vercelRawWebhook';
import handler from '../billing/webhook';

export const POST = createRawPostWebhookHandler(handler);

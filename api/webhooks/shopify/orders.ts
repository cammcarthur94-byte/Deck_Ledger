import handler from '../../../server-api/webhooks/shopify/orders';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default handler;

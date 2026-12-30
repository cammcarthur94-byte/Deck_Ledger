import handler from '../../../server-api/webhooks/ebay/orders';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default handler;

import handler from '../../../server-api/webhooks/square/orders';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default handler;

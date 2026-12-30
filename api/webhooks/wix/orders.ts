import handler from '../../../server-api/webhooks/wix/orders';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default handler;

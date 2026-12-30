import type {Request as ExpressRequest, Response as ExpressResponse} from 'express';

/**
 * Adapts an Express `(req, res)` webhook handler into a Vercel Web Standard
 * `POST(request: Request)` handler so Vercel's Node runtime never pre-parses
 * the JSON body and the exact raw Buffer is preserved for HMAC verification.
 */
export function createRawPostWebhookHandler(
  expressHandler: (req: ExpressRequest, res: ExpressResponse) => Promise<void> | void,
) {
  return async function POST(request: globalThis.Request): Promise<globalThis.Response> {
    const rawBody = Buffer.from(await request.arrayBuffer());
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    const mockReq = {
      method: request.method || 'POST',
      url: request.url,
      headers,
      body: rawBody,
      rawBody,
    } as unknown as ExpressRequest;

    let statusCode = 200;
    const responseHeaders: Record<string, string> = {};
    let responseBody: string | null = null;

    const mockRes = {
      status(code: number) {
        statusCode = code;
        return mockRes;
      },
      setHeader(name: string, value: string) {
        responseHeaders[name] = String(value);
        return mockRes;
      },
      json(payload: unknown) {
        if (!responseHeaders['Content-Type'] && !responseHeaders['content-type']) {
          responseHeaders['Content-Type'] = 'application/json; charset=utf-8';
        }
        responseBody = JSON.stringify(payload);
        return mockRes;
      },
      send(payload: unknown) {
        if (typeof payload === 'string') {
          responseBody = payload;
        } else if (Buffer.isBuffer(payload)) {
          responseBody = payload.toString('utf8');
        } else {
          if (!responseHeaders['Content-Type'] && !responseHeaders['content-type']) {
            responseHeaders['Content-Type'] = 'application/json; charset=utf-8';
          }
          responseBody = JSON.stringify(payload ?? '');
        }
        return mockRes;
      },
    } as unknown as ExpressResponse;

    await expressHandler(mockReq, mockRes);

    return new globalThis.Response(responseBody ?? '', {
      status: statusCode,
      headers: responseHeaders,
    });
  };
}

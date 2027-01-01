import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import inventoryLotImageProxyHandler, {
  validateLotImageProxyUrl,
} from '../../server-api/inventory/lots-image-proxy';

const proxyApiState = vi.hoisted(() => ({supabase: null as unknown}));
vi.mock('@/src/lib/marketplaces/serverClient', () => ({
  getServiceSupabase: () => proxyApiState.supabase,
  resolveAuthenticatedOrg: async () => ({ok: true, orgId: 'org-1'}),
}));

function makeRes() {
  let statusCode = 200;
  let body: unknown = null;
  const headers: Record<string, string> = {};
  const res = {
    status: (code: number) => {
      statusCode = code;
      return res;
    },
    json: (value: unknown) => {
      body = value;
      return res;
    },
    setHeader: (name: string, value: string) => {
      headers[name.toLowerCase()] = String(value);
      return res;
    },
    send: (value: unknown) => {
      body = value;
      return res;
    },
  };
  return {
    res: res as never,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeaders: () => headers,
  };
}

async function callProxy(query: Record<string, unknown>) {
  const out = makeRes();
  await inventoryLotImageProxyHandler(
    {method: 'GET', query} as never,
    out.res,
  );
  return out;
}

beforeEach(() => {
  proxyApiState.supabase = {};
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('lot image proxy URL validation', () => {
  it('allows trusted HTTPS card image hosts and Supabase storage object URLs', () => {
    const allowed = [
      'https://tcgplayer-cdn.tcgplayer.com/product/246843_200w.jpg',
      'https://product-images.tcgplayer.com/fit-in/437x437/246843.jpg',
      'https://images.pokemontcg.io/sv8/123.png',
      'https://cards.scryfall.io/normal/front/a/b/abcdef.jpg',
      'https://images.ygoprodeck.com/images/cards/12345678.jpg',
      'https://abcdefghij.supabase.co/storage/v1/object/public/card-photos/org-1/card.webp',
      'https://abcdefghij.supabase.co/storage/v1/object/sign/card-photos/org-1/card.webp?token=abc',
    ];
    for (const url of allowed) {
      expect(validateLotImageProxyUrl(url)?.hostname).toBe(new URL(url).hostname);
    }
  });

  it('rejects insecure, local, IP, credentialed, and non-allowlisted URLs', () => {
    const rejected = [
      'http://tcgplayer-cdn.tcgplayer.com/product/246843_200w.jpg',
      'https://localhost/a.jpg',
      'https://127.0.0.1/a.jpg',
      'https://169.254.169.254/latest/meta-data',
      'https://evil.example.com/a.jpg',
      'https://user:pass@tcgplayer-cdn.tcgplayer.com/product/246843_200w.jpg',
      'https://tcgplayer-cdn.tcgplayer.com:8443/product/246843_200w.jpg',
      'https://tcgplayer-cdn.tcgplayer.com.evil.example.com/a.jpg',
      'https://supabase.co/storage/v1/object/public/card-photos/a.webp',
      'https://abcdefghij.supabase.co/rest/v1/inventory_items',
      'not a url',
    ];
    for (const url of rejected) {
      expect(validateLotImageProxyUrl(url)).toBeNull();
    }
  });
});

describe('lot image proxy handler', () => {
  it('returns image bytes with content type, cache, and nosniff headers', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const fetchMock = vi.fn(async () =>
      new Response(bytes, {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'content-length': String(bytes.byteLength),
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const out = await callProxy({
      url: 'https://tcgplayer-cdn.tcgplayer.com/product/246843_200w.jpg',
    });

    expect(out.getStatus()).toBe(200);
    expect(Buffer.isBuffer(out.getBody())).toBe(true);
    expect(Array.from(out.getBody() as Buffer)).toEqual([137, 80, 78, 71]);
    expect(out.getHeaders()['content-type']).toBe('image/png');
    expect(out.getHeaders()['cache-control']).toBe('private, max-age=3600');
    expect(out.getHeaders()['x-content-type-options']).toBe('nosniff');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://tcgplayer-cdn.tcgplayer.com/product/246843_200w.jpg');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({Accept: 'image/*'});
    expect(JSON.stringify(init.headers)).not.toMatch(/cookie|authorization/i);
  });

  it('rejects non-image responses with 415', async () => {
    const fetchMock = vi.fn(async () =>
      new Response('<html>not an image</html>', {
        status: 200,
        headers: {'content-type': 'text/html; charset=utf-8'},
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const out = await callProxy({
      url: 'https://tcgplayer-cdn.tcgplayer.com/product/246843_200w.jpg',
    });

    expect(out.getStatus()).toBe(415);
    expect(out.getBody()).toMatchObject({error: expect.stringContaining('not an image')});
  });

  it('rejects invalid URLs before fetching and rejects oversized images', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(new Uint8Array([1]), {
        status: 200,
        headers: {
          'content-type': 'image/jpeg',
          'content-length': String(5 * 1024 * 1024 + 1),
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const rejected = await callProxy({url: 'http://tcgplayer-cdn.tcgplayer.com/a.jpg'});
    expect(rejected.getStatus()).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();

    const oversized = await callProxy({
      url: 'https://tcgplayer-cdn.tcgplayer.com/product/246843_200w.jpg',
    });
    expect(oversized.getStatus()).toBe(413);
  });
});

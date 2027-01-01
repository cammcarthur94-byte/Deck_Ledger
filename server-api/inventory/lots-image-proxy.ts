import type {Request, Response} from 'express';
import {
  getServiceSupabase,
  resolveAuthenticatedOrg,
} from '../../src/lib/marketplaces/serverClient';

const ALLOWED_IMAGE_HOSTS = new Set([
  'tcgplayer-cdn.tcgplayer.com',
  'product-images.tcgplayer.com',
  'images.pokemontcg.io',
  'cards.scryfall.io',
  'images.ygoprodeck.com',
]);

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 5000;

/**
 * Validates a card-image URL before it is fetched by the server.
 * Only trusted HTTPS card-image hosts are allowed. Supabase hosts are limited
 * to storage object paths. Credentials, non-default ports, and IP literals are
 * rejected because none of the allowlisted hosts use them.
 */
export function validateLotImageProxyUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;

  const host = parsed.hostname.toLowerCase();
  if (ALLOWED_IMAGE_HOSTS.has(host)) return parsed;

  if (
    host.length > '.supabase.co'.length &&
    host.endsWith('.supabase.co') &&
    parsed.pathname.startsWith('/storage/v1/object/')
  ) {
    return parsed;
  }

  return null;
}

export const validateImageProxyUrl = validateLotImageProxyUrl;

async function readLimitedBody(response: Response, maxBytes: number): Promise<Buffer | null> {
  const rawBody = (response as unknown as {body?: ReadableStream<Uint8Array> | null}).body;
  if (rawBody && typeof rawBody.getReader === 'function') {
    const reader = rawBody.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore cancel errors
          }
          return null;
        }
        chunks.push(value);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore release errors
      }
    }
    return Buffer.concat(
      chunks.map((chunk) => Buffer.from(chunk)),
      total,
    );
  }

  const arrayBuffer = await (response as unknown as {arrayBuffer: () => Promise<ArrayBuffer>}).arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  return buffer.byteLength > maxBytes ? null : buffer;
}

export default async function handler(req: Request, res: Response): Promise<void> {
  if (req.method !== 'GET') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(503).json({error: 'Database service unavailable'});
    return;
  }
  const auth = await resolveAuthenticatedOrg(req, supabase);
  if (!auth.ok) {
    res.status(auth.status).json({error: auth.error});
    return;
  }

  const targetUrl = validateLotImageProxyUrl(req.query?.url);
  if (!targetUrl) {
    res.status(400).json({error: 'Image URL is not allowed.'});
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(targetUrl.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: {Accept: 'image/*'},
    });

    if (!upstream.ok) {
      try {
        await upstream.body?.cancel();
      } catch {
        // ignore cancel errors
      }
      res.status(502).json({error: 'Could not fetch image from upstream host.'});
      return;
    }

    const contentType = (upstream.headers.get('content-type') ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!contentType.startsWith('image/')) {
      try {
        await upstream.body?.cancel();
      } catch {
        // ignore cancel errors
      }
      res.status(415).json({error: 'Upstream response is not an image.'});
      return;
    }

    const contentLengthHeader = upstream.headers.get('content-length');
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : NaN;
    if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
      try {
        await upstream.body?.cancel();
      } catch {
        // ignore cancel errors
      }
      res.status(413).json({error: 'Image is too large.'});
      return;
    }

    const bytes = await readLimitedBody(
      upstream as unknown as Response,
      MAX_IMAGE_BYTES,
    );
    if (!bytes) {
      res.status(413).json({error: 'Image is too large.'});
      return;
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(bytes);
  } catch {
    if (controller.signal.aborted) {
      res.status(504).json({error: 'Image fetch timed out.'});
      return;
    }
    res.status(502).json({error: 'Could not fetch image from upstream host.'});
  } finally {
    clearTimeout(timeout);
  }
}

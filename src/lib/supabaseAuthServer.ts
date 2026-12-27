import {webcrypto} from 'crypto';

const subtle = webcrypto.subtle;

interface JwkKey {
  kid?: string;
  kty: string;
  alg?: string;
  crv?: string;
  n?: string;
  e?: string;
  x?: string;
  y?: string;
  use?: string;
}

interface JwksPayload {
  keys: JwkKey[];
}

export interface VerifiedSupabaseJwt {
  sub: string;
  email: string | null;
  role: string | null;
  exp: number;
  iss: string | null;
  claims: Record<string, unknown>;
}

let cachedJwks: {url: string; fetchedAt: number; keys: JwkKey[]} | null = null;
const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;

export function getSupabaseJwksUrl(): string | null {
  const explicit = process.env.SUPABASE_JWKS_URL?.trim();
  if (explicit) {
    return explicit;
  }
  const baseUrl = process.env.SUPABASE_URL?.trim();
  if (!baseUrl) {
    return null;
  }
  return `${baseUrl.replace(/\/+$/, '')}/auth/v1/.well-known/jwks.json`;
}

function base64UrlToUint8Array(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const raw = Buffer.from(base64UrlToUint8Array(segment)).toString('utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function loadJwksKeys(jwksUrl: string, fetchImpl: typeof fetch = fetch): Promise<JwkKey[]> {
  if (
    cachedJwks &&
    cachedJwks.url === jwksUrl &&
    Date.now() - cachedJwks.fetchedAt < JWKS_CACHE_TTL_MS
  ) {
    return cachedJwks.keys;
  }

  const parsedUrl = new URL(jwksUrl);
  if (parsedUrl.protocol !== 'https:' || !parsedUrl.hostname.endsWith('.supabase.co')) {
    throw new Error('SUPABASE_JWKS_URL must point to an HTTPS *.supabase.co endpoint.');
  }

  const res = await fetchImpl(jwksUrl, {headers: {Accept: 'application/json'}});
  if (!res.ok) {
    throw new Error(`Failed to fetch Supabase JWKS (HTTP ${res.status}).`);
  }

  const payload = (await res.json()) as Partial<JwksPayload>;
  const keys = Array.isArray(payload.keys) ? payload.keys : [];
  cachedJwks = {url: jwksUrl, fetchedAt: Date.now(), keys};
  return keys;
}

/**
 * Verifies a Supabase user JWT on the server using the project's public JWKS endpoint
 * (`SUPABASE_JWKS_URL`). Supports RS256 and ES256 keys without requiring a shared secret.
 */
export async function verifySupabaseUserJwt(
  bearerOrJwt: string | undefined,
  options?: {
    jwksUrl?: string;
    fetchImpl?: typeof fetch;
    nowSeconds?: number;
  },
): Promise<VerifiedSupabaseJwt | null> {
  if (!bearerOrJwt || typeof bearerOrJwt !== 'string') {
    return null;
  }

  const token = bearerOrJwt.replace(/^Bearer\s+/i, '').trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{alg?: string; kid?: string}>(headerB64);
  const claims = decodeBase64UrlJson<Record<string, unknown>>(payloadB64);
  if (!header?.alg || !claims || typeof claims.sub !== 'string') {
    return null;
  }

  const nowSeconds = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  const exp = typeof claims.exp === 'number' ? claims.exp : 0;
  if (exp <= nowSeconds) {
    return null;
  }

  const jwksUrl = options?.jwksUrl ?? getSupabaseJwksUrl();
  if (!jwksUrl) {
    return null;
  }

  const keys = await loadJwksKeys(jwksUrl, options?.fetchImpl);
  const matchingKey =
    (header.kid ? keys.find((k) => k.kid === header.kid) : undefined) ?? keys[0];

  if (!matchingKey) {
    return null;
  }

  const signedBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signatureBytes = base64UrlToUint8Array(signatureB64);

  let valid = false;
  if (header.alg === 'ES256' && matchingKey.kty === 'EC') {
    const cryptoKey = await subtle.importKey(
      'jwk',
      matchingKey as JsonWebKey,
      {name: 'ECDSA', namedCurve: matchingKey.crv || 'P-256'},
      false,
      ['verify'],
    );
    valid = await subtle.verify(
      {name: 'ECDSA', hash: 'SHA-256'},
      cryptoKey,
      signatureBytes,
      signedBytes,
    );
  } else if (header.alg === 'RS256' && matchingKey.kty === 'RSA') {
    const cryptoKey = await subtle.importKey(
      'jwk',
      matchingKey as JsonWebKey,
      {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'},
      false,
      ['verify'],
    );
    valid = await subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signatureBytes, signedBytes);
  }

  if (!valid) {
    return null;
  }

  return {
    sub: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : null,
    role: typeof claims.role === 'string' ? claims.role : null,
    exp,
    iss: typeof claims.iss === 'string' ? claims.iss : null,
    claims,
  };
}

import type {SupabaseClient} from '@supabase/supabase-js';

export interface ParsedStorageSignedUrl {
  bucket: string;
  objectPath: string;
  expiresAt: number | null;
}

function readJwtExpiry(token: string | null): number | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as {exp?: unknown};
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

export function parseStorageSignedUrl(rawUrl: string | null | undefined): ParsedStorageSignedUrl | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const match = parsed.pathname.match(/^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/i);
  if (!match?.[1] || !match[2]) return null;
  let objectPath = match[2];
  try {
    objectPath = decodeURIComponent(match[2]);
  } catch {
    objectPath = match[2];
  }
  const token = parsed.searchParams.get('token');
  return {
    bucket: match[1],
    objectPath,
    expiresAt: readJwtExpiry(token),
  };
}

export function isStorageSignedUrlExpired(
  rawUrl: string | null | undefined,
  nowMs: number = Date.now(),
  skewMs = 60_000,
): boolean {
  const parsed = parseStorageSignedUrl(rawUrl);
  if (!parsed) return false;
  if (!parsed.expiresAt) return true;
  return parsed.expiresAt - skewMs <= nowMs;
}

export async function createFreshStorageSignedUrl(
  supabase: SupabaseClient | null,
  rawUrl: string | null | undefined,
  expiresInSeconds = 3600,
): Promise<string | null> {
  if (!supabase) return null;
  const parsed = parseStorageSignedUrl(rawUrl);
  if (!parsed) return null;
  const {data, error} = await supabase.storage
    .from(parsed.bucket)
    .createSignedUrl(parsed.objectPath, expiresInSeconds);
  if (error || !data?.signedUrl) return null;
  if (/^https?:\/\//i.test(data.signedUrl)) return data.signedUrl;
  const origin = new URL((rawUrl as string).trim()).origin;
  return `${origin}${data.signedUrl.startsWith('/') ? '' : '/'}${data.signedUrl}`;
}

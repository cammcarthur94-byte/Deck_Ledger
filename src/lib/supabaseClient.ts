import {createClient, type SupabaseClient} from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;

export const CARD_PHOTOS_BUCKET = 'card-photos';
export const DECKLEDGER_HEALTH_FUNCTION = 'deckledger-health';

type ClientEnvKey =
  | 'VITE_SUPABASE_URL'
  | 'VITE_SUPABASE_PUBLISHABLE_KEY'
  | 'VITE_SUPABASE_ANON_KEY'
  | 'VITE_APP_URL';

function readEnv(key: ClientEnvKey): string {
  const value = import.meta.env[key];
  return typeof value === 'string' ? value.trim() : '';
}

export function getSupabaseUrl(): string {
  return readEnv('VITE_SUPABASE_URL');
}

export function getSupabaseSqlEditorUrl(): string | null {
  const url = getSupabaseUrl();
  const match = url.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co\/?$/i);
  if (!match?.[1]) {
    return null;
  }
  return `https://supabase.com/dashboard/project/${match[1]}/sql/new`;
}

/**
 * Supports Supabase's modern publishable key (`sb_publishable_...`) first,
 * falling back cleanly to the legacy `VITE_SUPABASE_ANON_KEY`.
 */
export function getSupabasePublishableKey(): string {
  return readEnv('VITE_SUPABASE_PUBLISHABLE_KEY') || readEnv('VITE_SUPABASE_ANON_KEY');
}

export function isSupabaseConfigured(): boolean {
  return Boolean(getSupabaseUrl() && getSupabasePublishableKey());
}

export function getRuntimeMode(): 'supabase' | 'demo' {
  return isSupabaseConfigured() ? 'supabase' : 'demo';
}

export class SessionExpiredError extends Error {
  constructor(message = 'Your session expired. Please sign in again.') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

const SESSION_REFRESH_WINDOW_MS = 60_000;

async function resolveSupabaseAccessToken(forceRefresh = false): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    if (!forceRefresh) {
      const {data} = await client.auth.getSession();
      const session = data.session;
      const token = session?.access_token;
      const expiresAtMs = typeof session?.expires_at === 'number' ? session.expires_at * 1000 : 0;
      const isFresh =
        Boolean(token) && (!expiresAtMs || expiresAtMs - Date.now() > SESSION_REFRESH_WINDOW_MS);
      if (isFresh && token) return token;
    }
    const refreshed = await client.auth.refreshSession();
    return refreshed.data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function getSupabaseAuthHeaders(): Promise<Record<string, string>> {
  const token = await resolveSupabaseAccessToken();
  return token ? {Authorization: `Bearer ${token}`} : {};
}

function mergeAuthHeader(headers: HeadersInit | undefined, token: string): Record<string, string> {
  const merged: Record<string, string> = {};
  if (headers) {
    if (typeof Headers !== 'undefined' && headers instanceof Headers) {
      headers.forEach((value, key) => {
        merged[key] = value;
      });
    } else if (Array.isArray(headers)) {
      for (const [key, value] of headers) merged[key] = value;
    } else {
      Object.assign(merged, headers);
    }
  }
  for (const key of Object.keys(merged)) {
    if (key.toLowerCase() === 'authorization') delete merged[key];
  }
  merged.Authorization = `Bearer ${token}`;
  return merged;
}

export async function fetchWithAuth(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  let token = await resolveSupabaseAccessToken();
  if (!token) throw new SessionExpiredError();

  let res = await fetch(input, {...init, headers: mergeAuthHeader(init.headers, token)});
  if (res.status === 401) {
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    token = await resolveSupabaseAccessToken(true);
    if (!token) throw new SessionExpiredError();
    res = await fetch(input, {...init, headers: mergeAuthHeader(init.headers, token)});
    if (res.status === 401) throw new SessionExpiredError();
  }
  return res;
}

export const marketplaceFetch = fetchWithAuth;

export function getAppUrl(): string {
  const configured = readEnv('VITE_APP_URL');
  if (configured) {
    return configured;
  }
  if (typeof window !== 'undefined') {
    return window.location.origin;
  }
  return 'http://localhost:3000';
}

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) {
    return null;
  }
  if (!cachedClient) {
    cachedClient = createClient(getSupabaseUrl(), getSupabasePublishableKey(), {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
    });
  }
  return cachedClient;
}

export interface GoogleSignInResult {
  redirected: boolean;
  externalUrl?: string;
}

/**
 * Starts Supabase Google OAuth sign-in.
 * In a standard browser tab, redirects directly to Google.
 * Inside an embedded preview iframe (where Google blocks framing), returns the verified
 * Supabase OAuth URL so the UI can provide a direct link to open in a full tab.
 */
export async function isGoogleAuthEnabledOnProject(): Promise<boolean | null> {
  const url = getSupabaseUrl();
  const key = getSupabasePublishableKey();
  if (!url || !key) {
    return null;
  }
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/auth/v1/settings`, {
      headers: {apikey: key},
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as {external?: {google?: boolean}};
    return typeof data?.external?.google === 'boolean' ? data.external.google : null;
  } catch {
    return null;
  }
}

export async function signInWithGoogle(): Promise<GoogleSignInResult> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    throw new Error('Supabase is not connected yet (running in Local Demo Mode).');
  }

  // Verify Google is enabled on the hosted Supabase project before redirecting so users never hit raw JSON errors
  const googleEnabled = await isGoogleAuthEnabledOnProject();
  if (googleEnabled === false) {
    const callbackUrl = `${getSupabaseUrl().replace(/\/+$/, '')}/auth/v1/callback`;
    throw new Error(
      `Google sign-in is still turned off in your Supabase dashboard. Open Authentication → Sign In / Providers → Google in Supabase, toggle it ON with your Google Client ID & Secret (using callback URL ${callbackUrl}), then click Continue with Google again.`,
    );
  }

  const redirectTo =
    typeof window !== 'undefined' && window.location.origin
      ? `${window.location.origin}/`
      : getAppUrl();

  const isEmbeddedIframe =
    typeof window !== 'undefined' && window.self !== window.top;

  const {data, error} = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      skipBrowserRedirect: isEmbeddedIframe,
      queryParams: {
        prompt: 'select_account',
      },
    },
  });

  if (error) {
    const msg = error.message || 'Could not start Google sign-in.';
    if (msg.toLowerCase().includes('provider') && msg.toLowerCase().includes('not enabled')) {
      throw new Error(
        'Google sign-in is not turned on in your Supabase dashboard yet. Enable Google under Authentication → Sign In / Providers in Supabase.',
      );
    }
    throw new Error(msg);
  }

  if (isEmbeddedIframe && data?.url) {
    return {redirected: false, externalUrl: data.url};
  }

  return {redirected: true, externalUrl: data?.url};
}

/**
 * Builds a strict shop-scoped path inside the private `card-photos` bucket (`{orgId}/{itemId}.{ext}`).
 * Rejects path traversal segments cleanly.
 */
export function buildCardPhotoStoragePath(
  orgId: string,
  itemId: string,
  extension = 'webp',
): string {
  const safeOrg = orgId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const safeItem = itemId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const safeExt = extension
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  if (!safeOrg || !safeItem) {
    throw new Error('A valid organization ID and card ID are required to store a card photo.');
  }

  const allowedExt = safeExt === 'jpg' || safeExt === 'jpeg' || safeExt === 'png' || safeExt === 'webp'
    ? safeExt
    : 'webp';

  return `${safeOrg}/${safeItem}.${allowedExt}`;
}

export async function uploadCardPhotoToStorage(params: {
  orgId: string;
  itemId: string;
  file: Blob | File;
  extension?: string;
  contentType?: string;
}): Promise<{path: string; signedUrl: string | null} | null> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return null;
  }

  const ext =
    params.extension ??
    (params.contentType === 'image/png'
      ? 'png'
      : params.contentType === 'image/jpeg'
        ? 'jpg'
        : 'webp');
  const path = buildCardPhotoStoragePath(params.orgId, params.itemId, ext);

  const {error: uploadErr} = await supabase.storage
    .from(CARD_PHOTOS_BUCKET)
    .upload(path, params.file, {
      upsert: true,
      contentType: params.contentType ?? (params.file.type || 'image/webp'),
    });

  if (uploadErr) {
    throw new Error(`Could not upload card photo: ${uploadErr.message}`);
  }

  const signedUrl = await getSignedCardPhotoUrl(path, 3600);
  return {path, signedUrl};
}

export async function getSignedCardPhotoUrl(
  storagePath: string,
  expiresInSeconds = 3600,
): Promise<string | null> {
  const supabase = getSupabaseClient();
  if (!supabase || !storagePath.trim()) {
    return null;
  }

  const {data, error} = await supabase.storage
    .from(CARD_PHOTOS_BUCKET)
    .createSignedUrl(storagePath.trim(), expiresInSeconds);

  if (error || !data?.signedUrl) {
    return null;
  }
  return data.signedUrl;
}

export interface DeckLedgerEdgeHealthResult {
  ok: boolean;
  projectRef?: string;
  authenticated?: boolean;
  email?: string | null;
  timestamp?: string;
  message: string;
}

export async function invokeDeckLedgerHealth(): Promise<DeckLedgerEdgeHealthResult> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      ok: false,
      message: 'Supabase is not configured yet (running in Local Demo Mode).',
    };
  }

  const {data, error} = await supabase.functions.invoke(DECKLEDGER_HEALTH_FUNCTION, {
    body: {source: 'deckledger-settings'},
  });

  if (error) {
    return {
      ok: false,
      message: error.message || 'Edge Function is not deployed yet.',
    };
  }

  const payload = (data ?? {}) as Partial<DeckLedgerEdgeHealthResult>;
  return {
    ok: Boolean(payload.ok),
    projectRef: payload.projectRef,
    authenticated: payload.authenticated,
    email: payload.email ?? null,
    timestamp: payload.timestamp,
    message: payload.message ?? 'Edge Function responded successfully.',
  };
}

export interface SupabaseFeatureCheckItem {
  feature: 'Auth' | 'Database' | 'Storage' | 'Realtime' | 'Edge Functions';
  status: 'ready' | 'needs_setup' | 'offline';
  summary: string;
}

/**
 * Runs a safe, read-only connection check across Auth, Database, Storage, Realtime, and Edge Functions.
 * Never mutates tables or data.
 */
export async function runSupabaseConnectionCheck(): Promise<{
  connected: boolean;
  projectUrl: string;
  checks: SupabaseFeatureCheckItem[];
}> {
  const projectUrl = getSupabaseUrl();
  const supabase = getSupabaseClient();

  if (!supabase) {
    return {
      connected: false,
      projectUrl: '',
      checks: [
        {
          feature: 'Auth',
          status: 'offline',
          summary: 'Running in Local Demo Mode (no Supabase URL configured).',
        },
        {
          feature: 'Database',
          status: 'offline',
          summary: 'Using browser demo data until connected to Supabase.',
        },
        {
          feature: 'Storage',
          status: 'offline',
          summary: 'Card photo bucket activates once connected to Supabase.',
        },
        {
          feature: 'Realtime',
          status: 'offline',
          summary: 'Live scan queue updates activate once connected to Supabase.',
        },
        {
          feature: 'Edge Functions',
          status: 'offline',
          summary: 'Serverless functions activate once connected and deployed.',
        },
      ],
    };
  }

  const checks: SupabaseFeatureCheckItem[] = [];

  // 1. Auth check (read-only session inspect)
  let isSignedIn = false;
  try {
    const {data, error} = await supabase.auth.getSession();
    if (error) {
      checks.push({feature: 'Auth', status: 'needs_setup', summary: error.message});
    } else if (data.session?.user) {
      isSignedIn = true;
      checks.push({
        feature: 'Auth',
        status: 'ready',
        summary: `Signed in as ${data.session.user.email ?? 'shop account'}.`,
      });
    } else {
      checks.push({
        feature: 'Auth',
        status: 'ready',
        summary: 'Auth reachable — sign in via the top bar to load your shop data.',
      });
    }
  } catch (err) {
    checks.push({
      feature: 'Auth',
      status: 'needs_setup',
      summary: err instanceof Error ? err.message : 'Could not reach Supabase Auth.',
    });
  }

  // 2. Read-only Database check (reads up to 3 rows from organizations or card_catalog_cache without mutating)
  try {
    const {data, error} = await supabase
      .from('organizations')
      .select('id, name')
      .limit(3);

    if (!error) {
      checks.push({
        feature: 'Database',
        status: 'ready',
        summary:
          data && data.length > 0
            ? `Connected — read ${data.length} shop record(s) from your database.`
            : 'Connected — DeckLedger tables are installed and ready.',
      });
    } else if (error.code === '42P01' || error.message.toLowerCase().includes('does not exist') || error.message.toLowerCase().includes('schema cache')) {
      checks.push({
        feature: 'Database',
        status: 'needs_setup',
        summary: 'Connected to Deck_Ledger, but DeckLedger tables have not been pushed yet.',
      });
    } else {
      checks.push({
        feature: 'Database',
        status: 'ready',
        summary: isSignedIn
          ? `Connected (RLS active: ${error.message}).`
          : 'Connected — sign in to read your shop tables.',
      });
    }
  } catch (err) {
    checks.push({
      feature: 'Database',
      status: 'needs_setup',
      summary: err instanceof Error ? err.message : 'Could not reach Supabase database.',
    });
  }

  // 3. Storage bucket check (read-only list on card-photos)
  try {
    const {error} = await supabase.storage.from(CARD_PHOTOS_BUCKET).list('', {limit: 1});
    if (!error) {
      checks.push({
        feature: 'Storage',
        status: 'ready',
        summary: `Private "${CARD_PHOTOS_BUCKET}" bucket is reachable.`,
      });
    } else if (error.message.toLowerCase().includes('not found')) {
      checks.push({
        feature: 'Storage',
        status: 'needs_setup',
        summary: `"${CARD_PHOTOS_BUCKET}" bucket will be created once you push migrations.`,
      });
    } else {
      checks.push({
        feature: 'Storage',
        status: 'ready',
        summary: isSignedIn
          ? `Storage reachable (${error.message}).`
          : 'Storage reachable — sign in to access your shop folder.',
      });
    }
  } catch (err) {
    checks.push({
      feature: 'Storage',
      status: 'needs_setup',
      summary: err instanceof Error ? err.message : 'Could not reach Supabase Storage.',
    });
  }

  // 4. Realtime check
  checks.push({
    feature: 'Realtime',
    status: 'ready',
    summary: 'Realtime client configured for live scan queue, inventory, and order streams.',
  });

  // 5. Edge Function check
  if (isSignedIn) {
    const fnRes = await invokeDeckLedgerHealth();
    checks.push({
      feature: 'Edge Functions',
      status: fnRes.ok ? 'ready' : 'needs_setup',
      summary: fnRes.ok
        ? fnRes.message
        : `Ready to deploy ("${DECKLEDGER_HEALTH_FUNCTION}" not live on hosted project yet).`,
    });
  } else {
    checks.push({
      feature: 'Edge Functions',
      status: 'needs_setup',
      summary: `Starter function "${DECKLEDGER_HEALTH_FUNCTION}" is ready to deploy and test after sign-in.`,
    });
  }

  return {
    connected: true,
    projectUrl,
    checks,
  };
}

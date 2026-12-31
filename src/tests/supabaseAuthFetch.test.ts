import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const authMocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  refreshSession: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getSession: authMocks.getSession,
      refreshSession: authMocks.refreshSession,
    },
  }),
}));

import {
  SessionExpiredError,
  fetchWithAuth,
  marketplaceFetch,
} from '@/src/lib/supabaseClient';

const futureExpiresAt = () => Math.floor(Date.now() / 1000) + 3600;

describe('fetchWithAuth shared marketplace auth helper', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('attaches Authorization Bearer token and keeps existing headers with a valid session', async () => {
    authMocks.getSession.mockResolvedValue({
      data: {session: {access_token: 'valid-token', expires_at: futureExpiresAt()}},
    });
    fetchMock.mockResolvedValue(new Response('{"ok":true}', {status: 200}));

    const res = await fetchWithAuth('/api/marketplaces/verify', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Custom': 'yes'},
      body: '{}',
    });

    expect(res.status).toBe(200);
    expect(authMocks.refreshSession).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      'Content-Type': 'application/json',
      'X-Custom': 'yes',
      Authorization: 'Bearer valid-token',
    });
  });

  it('calls refreshSession when getSession returns null', async () => {
    authMocks.getSession.mockResolvedValue({data: {session: null}});
    authMocks.refreshSession.mockResolvedValue({
      data: {session: {access_token: 'refreshed-token', expires_at: futureExpiresAt()}},
    });
    fetchMock.mockResolvedValue(new Response('{}', {status: 200}));

    await marketplaceFetch('/api/marketplaces/verify', {method: 'POST'});

    expect(authMocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer refreshed-token');
  });

  it('calls refreshSession when the token expires within 60 seconds', async () => {
    authMocks.getSession.mockResolvedValue({
      data: {
        session: {
          access_token: 'expiring-token',
          expires_at: Math.floor(Date.now() / 1000) + 30,
        },
      },
    });
    authMocks.refreshSession.mockResolvedValue({
      data: {session: {access_token: 'fresh-token', expires_at: futureExpiresAt()}},
    });
    fetchMock.mockResolvedValue(new Response('{}', {status: 200}));

    await fetchWithAuth('/api/marketplaces/verify', {method: 'POST'});

    expect(authMocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer fresh-token');
  });

  it('does not send the request and throws SessionExpiredError when no token is available', async () => {
    authMocks.getSession.mockResolvedValue({data: {session: null}});
    authMocks.refreshSession.mockResolvedValue({data: {session: null}});

    const promise = fetchWithAuth('/api/marketplaces/oauth/connect', {method: 'POST'});

    await expect(promise).rejects.toBeInstanceOf(SessionExpiredError);
    await expect(promise).rejects.toThrow('Your session expired. Please sign in again.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refreshes once and retries after a 401 response', async () => {
    authMocks.getSession.mockResolvedValue({
      data: {session: {access_token: 'stale-token', expires_at: futureExpiresAt()}},
    });
    authMocks.refreshSession.mockResolvedValue({
      data: {session: {access_token: 'retry-token', expires_at: futureExpiresAt()}},
    });
    fetchMock
      .mockResolvedValueOnce(new Response('', {status: 401}))
      .mockResolvedValueOnce(new Response('{}', {status: 200}));

    const res = await fetchWithAuth('/api/marketplaces/verify', {method: 'POST'});

    expect(res.status).toBe(200);
    expect(authMocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer stale-token');
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer retry-token');
  });
});

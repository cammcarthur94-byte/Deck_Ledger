import {webcrypto} from 'crypto';
import {describe, expect, it, vi} from 'vitest';
import {verifySupabaseUserJwt} from '@/src/lib/supabaseAuthServer';
import {buildCardPhotoStoragePath} from '@/src/lib/supabaseClient';

const subtle = webcrypto.subtle;

function toBase64Url(input: Uint8Array | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : Buffer.from(input);
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('Supabase Storage Path Isolation & JWKS JWT Verification', () => {
  it('builds strict org-scoped card-photos storage paths and strips traversal characters', () => {
    expect(buildCardPhotoStoragePath('org-123', 'card_456', 'webp')).toBe('org-123/card_456.webp');
    expect(buildCardPhotoStoragePath('../org-123', '../../card-99', 'PNG')).toBe(
      'org-123/card-99.png',
    );
    expect(buildCardPhotoStoragePath('org-1', 'item-2', 'exe')).toBe('org-1/item-2.webp');
    expect(() => buildCardPhotoStoragePath('   ', 'item-2')).toThrow();
    expect(() => buildCardPhotoStoragePath('org-1', '///')).toThrow();
  });

  it('verifies a valid ES256 Supabase user JWT via JWKS and rejects expired or tampered tokens', async () => {
    const keyPair = await subtle.generateKey(
      {name: 'ECDSA', namedCurve: 'P-256'},
      true,
      ['sign', 'verify'],
    );
    const publicJwk = (await subtle.exportKey('jwk', keyPair.publicKey)) as Record<string, unknown>;
    const jwksPayload = {
      keys: [{...publicJwk, kid: 'deckledger-test-kid', alg: 'ES256', use: 'sig'}],
    };

    const mockFetch = vi.fn(async () => {
      return new Response(JSON.stringify(jwksPayload), {status: 200});
    }) as unknown as typeof fetch;

    const signJwt = async (claims: Record<string, unknown>) => {
      const header = toBase64Url(JSON.stringify({alg: 'ES256', typ: 'JWT', kid: 'deckledger-test-kid'}));
      const payload = toBase64Url(JSON.stringify(claims));
      const signingInput = new TextEncoder().encode(`${header}.${payload}`);
      const sigBuf = await subtle.sign(
        {name: 'ECDSA', hash: 'SHA-256'},
        keyPair.privateKey,
        signingInput,
      );
      return `${header}.${payload}.${toBase64Url(new Uint8Array(sigBuf))}`;
    };

    const jwksUrl = 'https://omuufuvriipyabhtfihu.supabase.co/auth/v1/.well-known/jwks.json';
    const nowSec = 1_800_000_000;

    // 1. Valid JWT passes verification
    const validToken = await signJwt({
      sub: 'user-uuid-123',
      email: 'owner@deckledger.shop',
      role: 'authenticated',
      iss: 'https://omuufuvriipyabhtfihu.supabase.co/auth/v1',
      exp: nowSec + 3600,
    });
    const verified = await verifySupabaseUserJwt(`Bearer ${validToken}`, {
      jwksUrl,
      fetchImpl: mockFetch,
      nowSeconds: nowSec,
    });
    expect(verified).not.toBeNull();
    expect(verified?.sub).toBe('user-uuid-123');
    expect(verified?.email).toBe('owner@deckledger.shop');

    // 2. Expired JWT fails closed
    const expiredToken = await signJwt({
      sub: 'user-uuid-123',
      exp: nowSec - 10,
    });
    const expiredResult = await verifySupabaseUserJwt(expiredToken, {
      jwksUrl,
      fetchImpl: mockFetch,
      nowSeconds: nowSec,
    });
    expect(expiredResult).toBeNull();

    // 3. Tampered JWT fails closed
    const parts = validToken.split('.');
    const tampered = `${parts[0]}.${toBase64Url(JSON.stringify({sub: 'attacker', exp: nowSec + 3600}))}.${parts[2]}`;
    const tamperedResult = await verifySupabaseUserJwt(tampered, {
      jwksUrl,
      fetchImpl: mockFetch,
      nowSeconds: nowSec,
    });
    expect(tamperedResult).toBeNull();

    // 4. Rejects non-supabase.co JWKS URLs (SSRF safeguard)
    await expect(
      verifySupabaseUserJwt(validToken, {
        jwksUrl: 'https://evil.example.com/jwks.json',
        fetchImpl: mockFetch,
        nowSeconds: nowSec,
      }),
    ).rejects.toThrow();
  });

  it('renders Continue with Google in AuthPlanModal and invokes onSignInWithGoogle on click', async () => {
    const React = await import('react');
    const {createRoot} = await import('react-dom/client');
    const {act} = await import('react');
    const {AuthPlanModal} = await import('@/src/components/AuthPlanModal');

    const onSignInWithGoogle = vi.fn(async () => ({redirected: true}));
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(AuthPlanModal, {
            open: true,
            canClose: false,
            runtimeMode: 'supabase',
            isAuthenticated: false,
            userEmail: '',
            organization: null,
            onClose: () => {},
            onSignIn: async () => {},
            onSignUp: async () => {},
            onSignInWithGoogle,
            onSignOut: async () => {},
            onCreateOrg: async () => {},
            onChangePlan: async () => {},
            onResetDemo: () => {},
          }),
        );
      });

      const googleBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Continue with Google'),
      );
      expect(googleBtn).toBeDefined();

      await act(async () => {
        googleBtn?.click();
      });

      expect(onSignInWithGoogle).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});

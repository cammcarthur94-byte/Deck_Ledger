import type {Request, Response} from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  getInMemoryOrgBilling,
  processStripeWebhookEvent,
  resetBillingQuotaStoreForTest,
} from '@/src/lib/billing/serverQuota';
import {extractTokenUsage} from '@/src/lib/gemini/server';
import {estimateGeminiCostUsd} from '@/src/lib/gemini/telemetry';
import {
  createPairingSession,
  resetPairingStoreForTest,
} from '@/src/lib/scanning/pairingStore';
import {resetRateLimitersForTest} from '@/src/lib/security/rateLimiter';

const mockGetServiceSupabase = vi.fn();

vi.mock('@/src/lib/marketplaces/serverClient', async () => {
  const actual = await vi.importActual<typeof import('@/src/lib/marketplaces/serverClient')>(
    '@/src/lib/marketplaces/serverClient',
  );
  return {
    ...actual,
    getServiceSupabase: () => mockGetServiceSupabase(),
  };
});

import orgMembersHandler from '@/server-api/org/members';
import scanHandler from '@/server-api/scan';
import batchHandler from '@/server-api/scans/batch';
import pairHandler from '@/server-api/scans/pair';
import uploadHandler from '@/server-api/scans/upload';

function createMockRes() {
  const headers: Record<string, string> = {};
  const state: {statusCode: number; body: unknown} = {statusCode: 200, body: null};
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
  } as unknown as Response;
  return {res, state, headers};
}

function createFakeSupabase(options: {
  validUserId?: string;
  memberOrgId?: string;
  batchOrgId?: string;
}) {
  return {
    auth: {
      getUser: vi.fn(async (token: string) => {
        if (token === 'valid-jwt' && options.validUserId) {
          return {data: {user: {id: options.validUserId}}, error: null};
        }
        return {data: {user: null}, error: new Error('Invalid token')};
      }),
    },
    from: vi.fn((table: string) => ({
      select: vi.fn(() => {
        const filters: Record<string, unknown> = {};
        const chain = {
          eq(col: string, val: unknown) {
            filters[col] = val;
            return chain;
          },
          maybeSingle: vi.fn(async () => {
            if (table === 'org_members') {
              if (
                filters.org_id === options.memberOrgId &&
                filters.user_id === options.validUserId
              ) {
                return {data: {role: 'owner'}, error: null};
              }
              return {data: null, error: null};
            }
            if (table === 'scan_sessions') {
              if (options.batchOrgId) {
                return {data: {org_id: options.batchOrgId}, error: null};
              }
              return {data: null, error: null};
            }
            return {data: null, error: null};
          }),
        };
        return chain;
      }),
    })),
  };
}

describe('P0/P1 Security, Rate Limiting, Telemetry & Billing Hardening', () => {
  beforeEach(() => {
    resetPairingStoreForTest();
    resetRateLimitersForTest();
    resetBillingQuotaStoreForTest();
    vi.clearAllMocks();
    mockGetServiceSupabase.mockReturnValue(null);
  });

  it('1. returns 401/403 on unauthenticated and cross-org requests to POST /api/scans/pair, GET /api/scans/batch, and POST /api/scan', async () => {
    const fakeSupabase = createFakeSupabase({
      validUserId: 'user-1',
      memberOrgId: 'org-A',
      batchOrgId: 'org-B',
    });
    mockGetServiceSupabase.mockReturnValue(fakeSupabase);

    // Unauthenticated POST /api/scans/pair -> 401
    {
      const {res, state} = createMockRes();
      await pairHandler(
        {method: 'POST', headers: {}, body: {orgId: 'org-A', batchId: 'batch-1'}} as unknown as Request,
        res,
      );
      expect(state.statusCode).toBe(401);
    }

    // Cross-org POST /api/scans/pair -> 403
    {
      const {res, state} = createMockRes();
      await pairHandler(
        {
          method: 'POST',
          headers: {authorization: 'Bearer valid-jwt'},
          body: {orgId: 'org-B', batchId: 'batch-1'},
        } as unknown as Request,
        res,
      );
      expect(state.statusCode).toBe(403);
    }

    // Unauthenticated GET /api/scans/batch -> 401
    {
      const {res, state} = createMockRes();
      await batchHandler(
        {method: 'GET', headers: {}, query: {batchId: 'batch-1'}} as unknown as Request,
        res,
      );
      expect(state.statusCode).toBe(401);
    }

    // Cross-org GET /api/scans/batch (batch belongs to org-B, user belongs to org-A) -> 403
    {
      const {res, state} = createMockRes();
      await batchHandler(
        {
          method: 'GET',
          headers: {authorization: 'Bearer valid-jwt'},
          query: {batchId: 'batch-1'},
        } as unknown as Request,
        res,
      );
      expect(state.statusCode).toBe(403);
    }

    // Unauthenticated POST /api/scan -> 401
    {
      const {res, state} = createMockRes();
      await scanHandler(
        {
          method: 'POST',
          headers: {},
          body: {
            orgId: 'org-A',
            mode: 'standard',
            image: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          },
        } as unknown as Request,
        res,
      );
      expect(state.statusCode).toBe(401);
    }

    // Cross-org POST /api/scan -> 403
    {
      const {res, state} = createMockRes();
      await scanHandler(
        {
          method: 'POST',
          headers: {authorization: 'Bearer valid-jwt'},
          body: {
            orgId: 'org-B',
            mode: 'standard',
            image: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          },
        } as unknown as Request,
        res,
      );
      expect(state.statusCode).toBe(403);
    }
  });

  it('2. returns 429 with Retry-After when exceeding RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE or brute-forcing short_code', async () => {
    const prevUploadLimit = process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE;
    const prevCodeLimit = process.env.RATE_LIMIT_SHORT_CODE_ATTEMPTS_PER_MINUTE;
    process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE = '2';
    process.env.RATE_LIMIT_SHORT_CODE_ATTEMPTS_PER_MINUTE = '3';

    try {
      const session = await createPairingSession({
        orgId: 'org-rl',
        batchId: 'batch-rl',
        supabase: null,
      });

      // 2 upload requests allowed (fail validation with 400 after rate check), 3rd -> 429
      for (let i = 0; i < 2; i += 1) {
        const {res, state} = createMockRes();
        await uploadHandler(
          {
            method: 'POST',
            ip: '10.0.0.1',
            headers: {},
            body: {pairingToken: session.pairing_token},
          } as unknown as Request,
          res,
        );
        expect(state.statusCode).toBe(400);
      }

      const upload429 = createMockRes();
      await uploadHandler(
        {
          method: 'POST',
          ip: '10.0.0.1',
          headers: {},
          body: {pairingToken: session.pairing_token},
        } as unknown as Request,
        upload429.res,
      );
      expect(upload429.state.statusCode).toBe(429);
      expect(Number(upload429.headers['retry-after'])).toBeGreaterThanOrEqual(1);

      // 3 short_code attempts allowed, 4th -> 429
      for (let i = 0; i < 3; i += 1) {
        const {res, state} = createMockRes();
        await pairHandler(
          {
            method: 'GET',
            ip: '10.0.0.2',
            headers: {},
            query: {code: '000000'},
          } as unknown as Request,
          res,
        );
        expect(state.statusCode).toBe(404);
      }

      const pair429 = createMockRes();
      await pairHandler(
        {
          method: 'GET',
          ip: '10.0.0.2',
          headers: {},
          query: {code: '000000'},
        } as unknown as Request,
        pair429.res,
      );
      expect(pair429.state.statusCode).toBe(429);
      expect(Number(pair429.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    } finally {
      process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE = prevUploadLimit;
      process.env.RATE_LIMIT_SHORT_CODE_ATTEMPTS_PER_MINUTE = prevCodeLimit;
    }
  });

  it('3. server.ts mounts /api/health, /api/billing/*, and /api/org/members cleanly with raw webhook body', async () => {
    const serverSrc = await fs.readFile(path.resolve('server.ts'), 'utf8');
    expect(serverSrc).toContain("'/api/health'");
    expect(serverSrc).toContain("'/api/billing/checkout'");
    expect(serverSrc).toContain("'/api/billing/portal'");
    expect(serverSrc).toContain("'/api/billing/webhook'");
    expect(serverSrc).toContain("'/api/org/members'");
    expect(serverSrc).toContain("app.use('/api/billing/webhook', express.raw");
  });

  it('4. extractTokenUsage captures thoughtsTokenCount and estimateGeminiCostUsd bills thinking tokens at output rate', () => {
    const usage = extractTokenUsage({
      promptTokenCount: 1000,
      candidatesTokenCount: 200,
      thoughtsTokenCount: 800,
    });
    expect(usage).toEqual({
      inputTokens: 1000,
      outputTokens: 200,
      thoughtsTokens: 800,
    });

    // gemini-3-flash-preview: input $0.30/1M, output $2.50/1M
    // 1000 * 0.30/1M + (200 + 800) * 2.50/1M = 0.0003 + 0.0025 = 0.0028
    const cost = estimateGeminiCostUsd({
      model: 'gemini-3-flash-preview',
      promptTokens: usage.inputTokens,
      candidateTokens: usage.outputTokens,
      thoughtsTokens: usage.thoughtsTokens,
    });
    expect(cost).toBe(0.0028);
  });

  it('5. $15 (+1,000) scan pack credits atomically with replay idempotency and exceeding seat limit returns 403 SEAT_LIMIT_REACHED', async () => {
    const orgId = 'org-pack-1000';
    const event = {
      id: 'evt_pack_1000_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          mode: 'payment',
          metadata: {
            org_id: orgId,
            purchase_type: 'scan_pack_1000',
          },
        },
      },
    };

    const first = await processStripeWebhookEvent({event, supabase: null});
    expect(first).toEqual({duplicate: false, handled: true});
    const afterFirst = getInMemoryOrgBilling(orgId);
    expect(afterFirst?.bonus_scans_balance).toBe(1000);

    // Replay must be deduplicated cleanly
    const replay = await processStripeWebhookEvent({event, supabase: null});
    expect(replay).toEqual({duplicate: true, handled: false});
    const afterReplay = getInMemoryOrgBilling(orgId);
    expect(afterReplay?.bonus_scans_balance).toBe(1000);

    // Starter plan has 1 seat; attempting to add a 2nd member without extra seats returns 403 SEAT_LIMIT_REACHED
    const blocked = createMockRes();
    await orgMembersHandler(
      {
        method: 'POST',
        headers: {},
        body: {
          orgId,
          email: 'staff@shop.com',
          planId: 'starter',
          currentMemberCount: 1,
          extraSeatsPurchased: 0,
        },
      } as unknown as Request,
      blocked.res,
    );
    expect(blocked.state.statusCode).toBe(403);
    expect((blocked.state.body as {code: string}).code).toBe('SEAT_LIMIT_REACHED');

    // Purchasing 1 extra seat (+$8/mo) allows the 2nd member
    const allowed = createMockRes();
    await orgMembersHandler(
      {
        method: 'POST',
        headers: {},
        body: {
          orgId,
          email: 'staff@shop.com',
          planId: 'starter',
          currentMemberCount: 1,
          extraSeatsPurchased: 1,
        },
      } as unknown as Request,
      allowed.res,
    );
    expect(allowed.state.statusCode).toBe(200);
  });
});

import crypto from 'node:crypto';
import type {Request, Response} from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createDefaultOrgBilling} from '@/src/lib/billing/plans';
import {
  getInMemoryOrgBilling,
  processStripeWebhookEvent,
  resetBillingQuotaStoreForTest,
  seedOrgBillingForTest,
} from '@/src/lib/billing/serverQuota';
import {extractTokenUsage} from '@/src/lib/gemini/server';
import {estimateGeminiCostUsd} from '@/src/lib/gemini/telemetry';
import {runSyncJobsWithBoundedConcurrency} from '@/src/lib/marketplaces/syncQueue';
import {verifyPlatformWebhookSignature} from '@/src/lib/marketplaces/webhookHandler';
import {
  createPairingSession,
  resetPairingStoreForTest,
} from '@/src/lib/scanning/pairingStore';
import {resetRateLimitersForTest} from '@/src/lib/security/rateLimiter';
import {persistWorkspaceDiff, sanitizeInventoryImageUrl} from '@/src/lib/workspaceDb';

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

  it('6. strips inline data:image/ base64 URLs from inventory_items.image_url in persistWorkspaceDiff', async () => {
    expect(sanitizeInventoryImageUrl('data:image/webp;base64,AAAA')).toBeNull();
    expect(sanitizeInventoryImageUrl('https://cdn.example.com/card.webp')).toBe(
      'https://cdn.example.com/card.webp',
    );

    const upsertedPayloads: Array<Array<Record<string, unknown>>> = [];
    const fakeSupabase = {
      from: () => ({
        upsert: async (rows: Array<Record<string, unknown>>) => {
          upsertedPayloads.push(rows);
          return {error: null};
        },
      }),
    };

    await persistWorkspaceDiff(
      'org-img-guard',
      {
        inventoryItems: {
          upserts: [
            {
              id: 'inv-1',
              org_id: 'org-img-guard',
              sku: 'SKU-1',
              category: 'Pokémon',
              title: 'Charizard',
              set_name: 'Base Set',
              card_number: '4',
              condition: 'NM',
              finish: 'Holo',
              grading_company: null,
              grade_value: null,
              quantity: 1,
              is_bulk: false,
              cost_basis: 10,
              market_price: 100,
              list_price: 100,
              location_id: null,
              location_slot: null,
              image_url: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
              status: 'in_stock',
              notes: '',
              created_at: '2026-12-29T00:00:00.000Z',
              updated_at: '2026-12-29T00:00:00.000Z',
            },
          ],
        },
      },
      fakeSupabase as never,
    );

    expect(upsertedPayloads).toHaveLength(1);
    expect(upsertedPayloads[0][0].image_url).toBeNull();
  });

  it('7. POST /api/scan ignores spoofed planTier and remainingScans in request body', async () => {
    const orgId = 'org-scan-spoof';
    // Server billing has trial exhausted (50/50)
    seedOrgBillingForTest(createDefaultOrgBilling(orgId, 'trial', 50, 0));

    const {res, state} = createMockRes();
    await scanHandler(
      {
        method: 'POST',
        headers: {},
        body: {
          orgId,
          planTier: 'scale',
          remainingScans: 99999,
          crops: [
            {
              region: 'full',
              mimeType: 'image/webp',
              base64Data: Buffer.alloc(128, 1).toString('base64'),
            },
          ],
        },
      } as unknown as Request,
      res,
    );

    expect(state.statusCode).toBe(402);
    expect((state.body as {code: string}).code).toBe('SCAN_QUOTA_EXCEEDED');
  });

  it('8. verifyPlatformWebhookSignature fails closed for unconfigured verifiers and validates WooCommerce HMAC', () => {
    const rawBody = Buffer.from('{"id":123}', 'utf8');
    const secret = 'whsec_test_secret';
    const ebaySig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    // Never fall through to verifyEbayHmac for mana_pool, tcgplayer, or cardmarket
    for (const platform of ['mana_pool', 'tcgplayer', 'cardmarket'] as const) {
      const check = verifyPlatformWebhookSignature({
        platform,
        rawBody,
        secret,
        signature: ebaySig,
      });
      expect(check).toEqual({
        ok: false,
        status: 501,
        reason: 'webhook_verifier_not_configured',
      });
    }

    // Unconfigured woocommerce (no secret) fails closed with 501
    expect(
      verifyPlatformWebhookSignature({
        platform: 'woocommerce',
        rawBody,
        secret: '',
        signature: ebaySig,
      }),
    ).toEqual({
      ok: false,
      status: 501,
      reason: 'webhook_verifier_not_configured',
    });

    // Configured woocommerce rejects eBay hex sig and accepts valid base64 HMAC-SHA256 sig
    expect(
      verifyPlatformWebhookSignature({
        platform: 'woocommerce',
        rawBody,
        secret,
        signature: ebaySig,
      }),
    ).toEqual({
      ok: false,
      status: 401,
      reason: 'invalid_signature',
    });

    const wcSig = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
    expect(
      verifyPlatformWebhookSignature({
        platform: 'woocommerce',
        rawBody,
        secret,
        signature: wcSig,
      }),
    ).toEqual({ok: true});
  });

  it('9. runSyncJobsWithBoundedConcurrency isolates channel failures and interleaves platforms', async () => {
    const orderExecuted: string[] = [];
    const makeJob = (id: string, platform: 'ebay' | 'shopify' | 'square') => ({
      id,
      org_id: 'org-1',
      connection_id: null,
      listing_id: null,
      platform,
      operation: 'sync_quantity' as const,
      payload: {sku: id, targetQuantity: 1},
      status: 'processing' as const,
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: '2026-12-29T00:00:00.000Z',
      last_error: null,
      created_at: '2026-12-29T00:00:00.000Z',
      updated_at: '2026-12-29T00:00:00.000Z',
    });

    const jobs = [
      makeJob('ebay-1', 'ebay'),
      makeJob('ebay-2', 'ebay'),
      makeJob('shopify-1', 'shopify'),
      makeJob('square-1', 'square'),
    ];

    const settled = await runSyncJobsWithBoundedConcurrency(
      jobs,
      async (job) => {
        orderExecuted.push(job.id);
        if (job.platform === 'ebay') {
          throw new Error('eBay timeout');
        }
        return job.id;
      },
      2,
    );

    // Round-robin interleaved: ebay-1, shopify-1, square-1, ebay-2
    expect(orderExecuted).toEqual(['ebay-1', 'shopify-1', 'square-1', 'ebay-2']);
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    expect(settled.filter((r) => r.status === 'rejected')).toHaveLength(2);
  });
});

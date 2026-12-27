import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ManaPoolAdapter, WooCommerceAdapter} from '@/src/lib/marketplaces/adapters';
import {
  buildCardmarketInventoryCsv,
  buildTcgplayerInventoryCsv,
} from '@/src/lib/marketplaces/csvExport';
import {processSyncQueueItem} from '@/src/lib/marketplaces/syncQueue';
import type {InventoryItem, MarketplaceSyncQueueItem} from '@/src/types/domain';

const {mockAuthorizeOrgAdminRequest, mockGetServiceSupabase} = vi.hoisted(() => ({
  mockAuthorizeOrgAdminRequest: vi.fn(),
  mockGetServiceSupabase: vi.fn(),
}));

vi.mock('@/src/lib/marketplaces/serverClient', () => ({
  authorizeOrgAdminRequest: mockAuthorizeOrgAdminRequest,
  getServiceSupabase: mockGetServiceSupabase,
}));

import connectCredentialsHandler from '@/server-api/marketplaces/connect-credentials';

function createMockRes() {
  const res: {
    statusCode: number;
    body: unknown;
    status: (code: number) => typeof res;
    json: (data: unknown) => typeof res;
  } = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: unknown) {
      this.body = data;
      return this;
    },
  };
  return res;
}

describe('New Marketplaces: Mana Pool, WooCommerce, TCGplayer & Cardmarket', () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = {...process.env};

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MARKETPLACE_ENCRYPTION_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    mockAuthorizeOrgAdminRequest.mockResolvedValue({ok: true, userId: 'user-1'});
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env = {...originalEnv};
  });

  it('ManaPoolAdapter sends X-ManaPool-* headers and respects HTTP 429 Retry-After in Sync Queue', async () => {
    const fetchSpy = vi.fn(async () => {
      return new Response('', {
        status: 429,
        headers: {'Retry-After': '45'},
      });
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    const adapter = new ManaPoolAdapter({
      accessToken: 'mp_secret_1234',
      externalStoreId: 'shop@example.com',
    });

    const job: MarketplaceSyncQueueItem = {
      id: 'job-1',
      org_id: 'org-1',
      connection_id: 'conn-1',
      listing_id: 'lst-1',
      platform: 'mana_pool',
      operation: 'publish_listing',
      payload: {
        inventoryItemId: 'inv-1',
        sku: 'MTG-MH3-001',
        title: 'Phlage, Titan of Fire',
        price: 25.5,
        quantity: 2,
        condition: 'NM',
      },
      status: 'queued',
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date('2026-12-27T12:00:00Z').toISOString(),
      last_error: null,
      created_at: new Date('2026-12-27T12:00:00Z').toISOString(),
      updated_at: new Date('2026-12-27T12:00:00Z').toISOString(),
    };

    const now = new Date('2026-12-27T12:00:00.000Z');
    const updated = await processSyncQueueItem(job, adapter, now);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const reqInit = (fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((reqInit.headers as Record<string, string>)['X-ManaPool-Email']).toBe('shop@example.com');
    expect((reqInit.headers as Record<string, string>)['X-ManaPool-Access-Token']).toBe('mp_secret_1234');

    expect(updated.status).toBe('retrying');
    expect(updated.last_error).toContain('45s');
    expect(updated.next_attempt_at).toBe(new Date(now.getTime() + 45_000).toISOString());
  });

  it('WooCommerceAdapter verifies credentials against /wp-json/wc/v3/products', async () => {
    const fetchSpy = vi.fn(async (url: RequestInfo | URL) => {
      expect(String(url)).toBe('https://mycardshop.com/wp-json/wc/v3/products?per_page=1');
      return new Response(JSON.stringify([{id: 10}]), {status: 200});
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    const adapter = new WooCommerceAdapter({
      accessToken: 'ck_test:cs_test',
      externalStoreId: 'https://mycardshop.com/',
    });
    const health = await adapter.verifyConnection();
    expect(health.ok).toBe(true);
    expect(health.badge).toBe('Live Connected');
  });

  it('connect-credentials encrypts Mana Pool token and never returns raw secret', async () => {
    const insertedPayloads: Array<Record<string, unknown>> = [];
    mockGetServiceSupabase.mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({data: null}),
            }),
          }),
        }),
        insert: (payload: Record<string, unknown>) => {
          insertedPayloads.push(payload);
          return {
            select: () => ({
              single: async () => ({
                data: {
                  id: 'conn-mp-1',
                  org_id: payload.org_id,
                  platform: payload.platform,
                  account_label: payload.account_label,
                  external_store_id: payload.external_store_id,
                  status: payload.status,
                  mode: payload.mode,
                  settings: payload.settings,
                },
                error: null,
              }),
            }),
          };
        },
      }),
    });

    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ok: true}), {status: 200})) as typeof fetch;

    const res = createMockRes();
    await connectCredentialsHandler(
      {
        method: 'POST',
        headers: {authorization: 'Bearer jwt-token'},
        body: {
          orgId: 'org-1',
          platform: 'mana_pool',
          email: 'seller@deckledger.test',
          apiAccessToken: 'mp_live_supersecret9876',
        },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    expect(insertedPayloads[0]?.encrypted_access_token).toBeTruthy();
    expect(insertedPayloads[0]?.encrypted_access_token).not.toContain('mp_live_supersecret9876');
    const serializedRes = JSON.stringify(res.body);
    expect(serializedRes).not.toContain('mp_live_supersecret9876');
    expect(serializedRes).toContain('••••9876');
  });

  it('generates TCGplayer and Cardmarket formatted CSV exports', () => {
    const items: InventoryItem[] = [
      {
        id: 'inv-1',
        org_id: 'org-1',
        sku: 'PKM-SVI-001',
        category: 'Pokémon',
        title: 'Pikachu ex',
        set_name: 'Surging Sparks',
        card_number: '057/191',
        condition: 'LP',
        finish: 'Holo',
        grading_company: null,
        grade_value: null,
        quantity: 3,
        is_bulk: false,
        cost_basis: 5,
        market_price: 10,
        list_price: 12,
        location_id: null,
        location_slot: 'A-01',
        image_url: null,
        status: 'in_stock',
        notes: '',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    const tcgCsv = buildTcgplayerInventoryCsv(items, {markupPercent: 10, directEligibleDefault: true});
    expect(tcgCsv).toContain('Product Name');
    expect(tcgCsv).toContain('Pikachu ex');
    expect(tcgCsv).toContain('13.20');
    expect(tcgCsv).toContain('Yes');

    const cmCsv = buildCardmarketInventoryCsv(items, {
      defaultLanguage: 'German',
      conditionMapping: 'tcg_to_cm',
    });
    expect(cmCsv).toContain('Price (EUR)');
    expect(cmCsv).toContain('German');
    expect(cmCsv).toContain('EX'); // LP mapped to EX in Cardmarket
  });
});

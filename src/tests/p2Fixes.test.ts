import type {Request, Response} from 'express';
import {describe, expect, it, vi} from 'vitest';
import {verifyCronAuthorization} from '../../server-api/cron/sync-tcgcsv';
import {normalizeOrgMemberRole} from '../../server-api/org/members';
import {
  computeAnalyticsSalesSummary,
  computeSalesByGame,
} from '@/src/lib/analytics/metrics';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {buildTcgplayerInventoryCsv} from '@/src/lib/marketplaces/csvExport';
import {resolveAuthenticatedOrg} from '@/src/lib/marketplaces/serverClient';

describe('P2 Fixes Verification Suite', () => {
  it('F-22: verifyCronAuthorization enforces constant-time exact Bearer secret check', () => {
    expect(verifyCronAuthorization('Bearer my-cron-secret', 'my-cron-secret')).toBe(true);
    expect(verifyCronAuthorization('Bearer wrong-secret', 'my-cron-secret')).toBe(false);
    expect(verifyCronAuthorization('Bearer my-cron-secre', 'my-cron-secret')).toBe(false);
    expect(verifyCronAuthorization('Bearer anything', '')).toBe(false);
    expect(verifyCronAuthorization(undefined, 'my-cron-secret')).toBe(false);
  });

  it('F-24: import-commit writes normalized card_name and collector_number on merged updates', async () => {
    const updateCalls: Array<Record<string, unknown>> = [];
    const mockSupabase = {
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: {user: {id: 'u-1', email: 'a@b.com'}},
          error: null,
        }),
      },
      from: vi.fn((table: string) => {
        if (table === 'org_members') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({data: {role: 'admin'}, error: null}),
                }),
              }),
            }),
          };
        }
        if (table === 'organizations') {
          return {
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: createDemoWorkspace().organization,
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'storage_locations') {
          return {
            select: () => ({
              eq: async () => ({data: [], error: null}),
            }),
          };
        }
        if (table === 'inventory_items') {
          const existing = {
            ...createDemoWorkspace().inventoryItems[0],
            id: 'inv-merge-1',
            org_id: 'org-1',
            title: 'Charizard ex',
            set_name: 'Obsidian Flames',
            card_number: '125/197',
            condition: 'NM',
            finish: 'holo',
            language: 'EN',
            quantity: 1,
            deleted_at: null,
          };
          const chain = {
            eq: () => chain,
            is: () => chain,
            or: async () => ({data: [existing], error: null}),
          };
          return {
            select: () => chain,
            update: (payload: Record<string, unknown>) => {
              updateCalls.push(payload);
              return {
                eq: () => ({
                  eq: async () => ({error: null}),
                }),
              };
            },
          };
        }
        return {};
      }),
    };

    const serverClient = await import('@/src/lib/marketplaces/serverClient');
    const spy = vi
      .spyOn(serverClient, 'getServiceSupabase')
      .mockReturnValue(mockSupabase as never);

    try {
      const {default: importCommitHandler} = await import(
        '../../server-api/inventory/import-commit'
      );
      let statusCode = 200;
      const res = {
        status(c: number) {
          statusCode = c;
          return res;
        },
        json: vi.fn().mockReturnThis(),
      } as unknown as Response;

      await importCommitHandler(
        {
          method: 'POST',
          headers: {authorization: 'Bearer tok'},
          body: {
            orgId: 'org-1',
            duplicateMode: 'merge',
            quantityMode: 'add',
            rows: [
              {
                rowNumber: 1,
                deckledger_id: 'inv-merge-1',
                title: 'Charizard ex - 125/197',
                category: 'Pokémon TCG',
                set_name: 'Obsidian Flames',
                card_number: '#125/197',
                condition: 'NM',
                finish: 'holo',
                language: 'EN',
                quantity: 2,
                purchase_cost: 5,
                market_price: 20,
                list_price: 22,
                location_name: '',
                location_slot: '',
                notes: '',
              },
            ],
          },
        } as unknown as Request,
        res,
      );

      expect(statusCode).toBe(200);
      expect(updateCalls).toHaveLength(1);
      expect(updateCalls[0].card_name).toBe('Charizard ex');
      expect(updateCalls[0].title).toBe('Charizard ex');
      expect(updateCalls[0].collector_number).toBe('125/197');
      expect(updateCalls[0].card_number).toBe('125/197');
    } finally {
      spy.mockRestore();
    }
  });

  it('F-27: normalizeOrgMemberRole maps staff and unknown roles to member', () => {
    expect(normalizeOrgMemberRole('admin')).toBe('admin');
    expect(normalizeOrgMemberRole('staff')).toBe('member');
    expect(normalizeOrgMemberRole('member')).toBe('member');
    expect(normalizeOrgMemberRole(undefined)).toBe('member');
  });

  it('F-30: buildTcgplayerInventoryCsv escapes formula injection prefixes', () => {
    const demo = createDemoWorkspace();
    const evilItems = [
      {
        ...demo.inventoryItems[0],
        sku: '=CMD()',
        title: '+SUM(A1:A2)',
        set_name: '-10+20',
        card_number: '@HYPERLINK',
        quantity: 1,
        list_price: 5.0,
      },
    ];
    const csv = buildTcgplayerInventoryCsv(evilItems);
    const lines = csv.split('\n');
    expect(lines[1]).toContain("'=CMD()");
    expect(lines[1]).toContain("'+SUM(A1:A2)");
    expect(lines[1]).toContain("'-10+20");
    expect(lines[1]).toContain("'@HYPERLINK");
  });

  it('F-37: resolveAuthenticatedOrg validates requested orgId and rejects multi-org users without orgId', async () => {
    const makeSupabase = (memberships: Array<{org_id: string; role: string}>) =>
      ({
        auth: {
          getUser: vi.fn().mockResolvedValue({
            data: {user: {id: 'u-1', email: 'u@example.com'}},
            error: null,
          }),
        },
        from: vi.fn(() => ({
          select: () => ({
            eq: (_col: string, val: string) => {
              // Authorize branch: .eq('org_id', ...).eq('user_id', ...).maybeSingle()
              // Fallback branch: .eq('user_id', ...).limit(2)
              return {
                eq: () => ({
                  maybeSingle: async () => {
                    const found = memberships.find((m) => m.org_id === val);
                    return {data: found ? {role: found.role} : null, error: null};
                  },
                }),
                limit: async () => ({
                  data: memberships.map((m) => ({org_id: m.org_id})),
                  error: null,
                }),
              };
            },
          }),
        })),
      }) as never;

    const multiSupa = makeSupabase([
      {org_id: 'org-a', role: 'owner'},
      {org_id: 'org-b', role: 'member'},
    ]);

    // Multi-org user omitting orgId -> 400
    const missingOrg = await resolveAuthenticatedOrg(
      {headers: {authorization: 'Bearer tok'}, body: {}},
      multiSupa,
    );
    expect(missingOrg.ok).toBe(false);
    if (!missingOrg.ok) expect(missingOrg.status).toBe(400);

    // Multi-org user requesting org-b -> succeeds for org-b
    const explicitOrg = await resolveAuthenticatedOrg(
      {headers: {authorization: 'Bearer tok'}, body: {orgId: 'org-b'}},
      multiSupa,
    );
    expect(explicitOrg).toEqual({
      ok: true,
      orgId: 'org-b',
      userId: 'u-1',
      email: 'u@example.com',
    });

    // Multi-org user requesting org-c (not a member) -> 403
    const forbiddenOrg = await resolveAuthenticatedOrg(
      {headers: {authorization: 'Bearer tok'}, body: {orgId: 'org-c'}},
      multiSupa,
    );
    expect(forbiddenOrg.ok).toBe(false);
    if (!forbiddenOrg.ok) expect(forbiddenOrg.status).toBe(403);

    // Single-org user omitting orgId -> falls back to their single org
    const singleSupa = makeSupabase([{org_id: 'org-only', role: 'owner'}]);
    const singleOrg = await resolveAuthenticatedOrg(
      {headers: {authorization: 'Bearer tok'}, body: {}},
      singleSupa,
    );
    expect(singleOrg).toEqual({
      ok: true,
      orgId: 'org-only',
      userId: 'u-1',
      email: 'u@example.com',
    });
  });

  it('N-02: computeSalesByGame does not double-convert cost_basis by fx_rate_snapshot and matches computePeriodTotals', () => {
    const demo = createDemoWorkspace();
    const order = {
      ...demo.orders[0],
      id: 'ord-n02',
      status: 'paid' as const,
      ordered_at: new Date().toISOString(),
      total_amount: 100, // USD
      sales_tax: 0,
      fee_amount: 10, // USD
      shipping_cost: 5, // USD
      packaging_cost: 0,
      fx_rate_snapshot: 1.4, // -> 140 CAD gross, 14 CAD fees, 7 CAD shipping
    };
    const item = {
      ...demo.inventoryItems[0],
      id: 'inv-n02',
      category: 'Pokémon TCG',
      cost_basis: 30, // already in CAD (base_currency)
    };
    const orderItem = {
      ...demo.orderItems[0],
      id: 'oi-n02',
      order_id: 'ord-n02',
      inventory_item_id: 'inv-n02',
      quantity: 1,
      unit_price: 100, // USD -> 140 CAD
    };
    const workspace = {
      ...demo,
      orders: [order],
      inventoryItems: [item],
      orderItems: [orderItem],
    };

    const byGame = computeSalesByGame(workspace, [order]);
    const {summary} = computeAnalyticsSalesSummary(workspace, 'all');

    expect(byGame).toHaveLength(1);
    expect(byGame[0].totalSales).toBeCloseTo(summary.gross, 2);
    expect(byGame[0].netProfit).toBeCloseTo(summary.netProfit, 2);
    // 140 - 30 - 14 - 7 = 89
    expect(byGame[0].netProfit).toBe(89);
  });
});

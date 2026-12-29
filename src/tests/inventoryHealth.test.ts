import {describe, expect, it} from 'vitest';
import {findAgingDeadStock} from '@/src/lib/catalog/intelligence';
import {
  applyTieredAgingRules,
  buildBundleLotPlan,
  computeBulkAgingMarkdown,
} from '@/src/lib/catalog/inventoryHealth';
import type {InventoryItem} from '@/src/types/domain';

function makeItem(overrides: Partial<InventoryItem>): InventoryItem {
  const now = '2026-12-29T12:00:00.000Z';
  return {
    id: 'item-1',
    org_id: 'org-1',
    sku: 'SKU-1',
    category: 'Magic: The Gathering',
    title: 'Lightning Bolt',
    set_name: 'Foundations',
    card_number: '101',
    condition: 'NM',
    finish: 'Normal',
    grading_company: null,
    grade_value: null,
    quantity: 4,
    is_bulk: false,
    cost_basis: 1.0,
    market_price: 2.5,
    list_price: 3.0,
    location_id: null,
    location_slot: null,
    image_url: null,
    status: 'in_stock',
    notes: '',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

describe('Automated Inventory Health & Stale-Stock Recovery', () => {
  it('flags aging cards across 60, 90, and 180 day thresholds and applies tiered rules', () => {
    const nowMs = Date.parse('2026-12-29T12:00:00.000Z');
    const daysAgo = (d: number) => new Date(nowMs - d * 86_400_000).toISOString();

    const items: InventoryItem[] = [
      makeItem({id: 'a-30', created_at: daysAgo(30), list_price: 10}),
      makeItem({id: 'a-65', created_at: daysAgo(65), list_price: 10}),
      makeItem({id: 'a-95', created_at: daysAgo(95), list_price: 20}),
      makeItem({id: 'a-190', created_at: daysAgo(190), list_price: 40}),
      makeItem({id: 'a-bulk', created_at: daysAgo(200), is_bulk: true, list_price: 50}),
    ];

    expect(findAgingDeadStock(items, 60, nowMs).map((x) => x.item.id)).toEqual([
      'a-190',
      'a-95',
      'a-65',
    ]);
    expect(findAgingDeadStock(items, 90, nowMs).map((x) => x.item.id)).toEqual(['a-190', 'a-95']);
    expect(findAgingDeadStock(items, 180, nowMs).map((x) => x.item.id)).toEqual(['a-190']);

    const tiered = applyTieredAgingRules(items, undefined, nowMs);
    expect(tiered.appliedCount).toBe(3);
    expect(tiered.tierCounts).toEqual({60: 1, 90: 1, 180: 1});
    expect(tiered.updatedItems.find((i) => i.id === 'a-65')?.list_price).toBe(9);
    expect(tiered.updatedItems.find((i) => i.id === 'a-95')?.list_price).toBe(17);
    expect(tiered.updatedItems.find((i) => i.id === 'a-190')?.list_price).toBe(30);
  });

  it('computes 1-click bulk markdown and liquidation actions', () => {
    const items = [
      makeItem({id: 'x1', list_price: 10}),
      makeItem({id: 'x2', list_price: 25}),
    ];

    const drop10 = computeBulkAgingMarkdown(items, 'drop_10');
    expect(drop10.updatedItems.map((i) => i.list_price)).toEqual([9, 22.5]);

    const liq = computeBulkAgingMarkdown(items, 'liquidation');
    expect(liq.updatedItems.map((i) => i.list_price)).toEqual([8, 20]);
    expect(liq.updatedItems[0].notes).toContain('Queued for Auction / Liquidation');
  });

  it('builds a bundle lot SKU and deducts underlying single quantities atomically', () => {
    const items = [
      makeItem({id: 'c1', title: 'Lightning Bolt', quantity: 4, cost_basis: 1.0, market_price: 2.5}),
      makeItem({id: 'c2', title: 'Counterspell', quantity: 2, cost_basis: 0.75, market_price: 1.5}),
    ];

    const plan = buildBundleLotPlan(
      items,
      {
        title: '10x Modern Staples Playlot',
        sku: 'LOT-MOD-001',
        category: 'Magic: The Gathering',
        listPrice: 12.0,
        lotCopies: 1,
        components: [
          {itemId: 'c1', quantityPerLot: 3},
          {itemId: 'c2', quantityPerLot: 2},
        ],
      },
      'org-1',
    );

    expect(plan.bundleItem.sku).toBe('LOT-MOD-001');
    expect(plan.bundleItem.is_bulk).toBe(true);
    expect(plan.bundleItem.cost_basis).toBe(4.5);
    expect(plan.bundleItem.market_price).toBe(10.5);
    expect(plan.bundleItem.list_price).toBe(12.0);
    expect(plan.totalCardsConsumed).toBe(5);
    expect(plan.bundleItem.notes).toContain('3x Lightning Bolt, 2x Counterspell');

    const updatedC1 = plan.updatedComponents.find((i) => i.id === 'c1');
    const updatedC2 = plan.updatedComponents.find((i) => i.id === 'c2');
    expect(updatedC1?.quantity).toBe(1);
    expect(updatedC1?.status).toBe('in_stock');
    expect(updatedC2?.quantity).toBe(0);
    expect(updatedC2?.status).toBe('sold_out');
  });

  it('throws when bundle components exceed available stock', () => {
    const items = [makeItem({id: 'c1', title: 'Lightning Bolt', quantity: 2})];
    expect(() =>
      buildBundleLotPlan(
        items,
        {
          title: 'Playset',
          category: 'Magic: The Gathering',
          listPrice: 8,
          lotCopies: 2,
          components: [{itemId: 'c1', quantityPerLot: 2}],
        },
        'org-1',
      ),
    ).toThrow(/Not enough stock/);
  });
});

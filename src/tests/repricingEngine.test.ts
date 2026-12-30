import {describe, expect, it} from 'vitest';
import {evaluateRepricingRules} from '@/src/lib/repricingEngine';
import type {InventoryItem, PriceRule} from '@/src/types/domain';

function makeItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: 'item-1',
    org_id: 'org-1',
    sku: 'PKM-001',
    category: 'Pokémon',
    title: 'Charizard ex',
    set_name: 'Obsidian Flames',
    card_number: '125/197',
    condition: 'NM',
    finish: 'Holo',
    grading_company: null,
    grade_value: null,
    quantity: 1,
    is_bulk: false,
    cost_basis: 5,
    market_price: 20,
    market_price_usd: 20,
    list_price: 20,
    location_id: 'loc-1',
    location_slot: 'A-001',
    image_url: null,
    status: 'in_stock',
    notes: '',
    created_at: '2026-10-01T00:00:00.000Z',
    updated_at: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeRule(overrides: Partial<PriceRule> = {}): PriceRule {
  return {
    id: 'rule-1',
    org_id: 'org-1',
    name: 'Test Rule',
    is_active: true,
    priority: 100,
    trigger_type: 'aging_unsold',
    scope: {exclude_bulk: true},
    trigger_config: {
      tiers: [
        {days: 30, adjustment_type: 'pct_vs_market', value: -10},
        {days: 60, adjustment_type: 'pct_vs_market', value: -20},
      ],
      base: 'market_price',
    },
    approval_mode: 'queue',
    guardrails: {
      min_price_floor: 0.5,
      min_margin_over_cost_pct: null,
      max_single_drop_pct: 25,
      cooldown_days: 7,
      min_delta_amount: 0.1,
      min_delta_pct: 2,
      rounding_mode: 'exact',
    },
    created_at: '2026-10-01T00:00:00.000Z',
    updated_at: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('Automatic Repricing Engine', () => {
  it('applies only the highest matching aging tier on day 65 (60d -20%, not 30d + 60d stacked)', () => {
    const now = new Date('2026-12-05T00:00:00.000Z'); // 65 days after 2026-10-01
    const item = makeItem({
      created_at: '2026-10-01T00:00:00.000Z',
      market_price: 20,
      market_price_usd: 20,
      list_price: 20,
    });
    const rule = makeRule();

    const res = evaluateRepricingRules({
      items: [item],
      rules: [rule],
      now,
    });

    expect(res.candidates).toHaveLength(1);
    // 20 * (1 - 0.20) = 16.00 (not 20 * 0.9 * 0.8 = 14.40)
    expect(res.candidates[0].proposedPrice).toBe(16);
    expect(res.candidates[0].reason).toContain('60d+ tier');
  });

  it('triggers match-market proposal when market drops >= 10%', () => {
    const now = new Date('2026-12-29T00:00:00.000Z');
    const item = makeItem({
      market_price: 18,
      market_price_usd: 18,
      list_price: 20,
    });
    const rule = makeRule({
      id: 'rule-mkt',
      trigger_type: 'market_delta_pct',
      trigger_config: {
        direction: 'down',
        threshold_pct: 10,
        action: 'match_market',
        value: 0,
      },
    });

    const res = evaluateRepricingRules({
      items: [item],
      rules: [rule],
      previousMarketByItemId: {'item-1': 20},
      currentMarketByItemId: {'item-1': 18},
      now,
    });

    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0].proposedPrice).toBe(18);
    expect(res.candidates[0].reason).toContain('dropped 10.0%');
  });

  it('skips manual_price_override items', () => {
    const now = new Date('2026-12-05T00:00:00.000Z');
    const item = makeItem({manual_price_override: true});
    const res = evaluateRepricingRules({
      items: [item],
      rules: [makeRule()],
      now,
    });
    expect(res.candidates).toHaveLength(0);
    expect(res.skippedIneligible).toBe(1);
  });

  it('clamps proposed price to min_price_floor and cost + min_margin_over_cost_pct', () => {
    const now = new Date('2026-12-05T00:00:00.000Z');
    const item = makeItem({
      cost_basis: 15,
      market_price: 20,
      market_price_usd: 20,
      list_price: 22,
    });
    const rule = makeRule({
      guardrails: {
        min_price_floor: 10,
        min_margin_over_cost_pct: 20, // 15 * 1.20 = 18.00 > 16.00
        max_single_drop_pct: 25,
        cooldown_days: 7,
        min_delta_amount: 0.1,
        min_delta_pct: 2,
        rounding_mode: 'exact',
      },
    });

    const res = evaluateRepricingRules({
      items: [item],
      rules: [rule],
      now,
    });

    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0].proposedPrice).toBe(18);
  });

  it('skips items repriced within cooldown_days', () => {
    const now = new Date('2026-12-05T00:00:00.000Z');
    const item = makeItem({
      last_repriced_at: '2026-12-01T00:00:00.000Z', // 4 days ago < 7d cooldown
    });
    const res = evaluateRepricingRules({
      items: [item],
      rules: [makeRule()],
      now,
    });
    expect(res.candidates).toHaveLength(0);
    expect(res.skippedCooldown).toBe(1);
  });

  it('forces approval_mode=queue when drop exceeds max_single_drop_pct even on auto rules', () => {
    const now = new Date('2026-12-05T00:00:00.000Z');
    const item = makeItem({
      market_price: 10,
      market_price_usd: 10,
      list_price: 20,
    });
    const rule = makeRule({
      approval_mode: 'auto',
      trigger_type: 'market_delta_pct',
      trigger_config: {
        direction: 'down',
        threshold_pct: 10,
        action: 'match_market',
      },
      guardrails: {
        max_single_drop_pct: 25, // 50% drop > 25%
        cooldown_days: 7,
        min_delta_amount: 0.1,
        min_delta_pct: 2,
        rounding_mode: 'exact',
      },
    });

    const res = evaluateRepricingRules({
      items: [item],
      rules: [rule],
      previousMarketByItemId: {'item-1': 20},
      currentMarketByItemId: {'item-1': 10},
      now,
    });

    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0].circuitBreakerTriggered).toBe(true);
    expect(res.candidates[0].effectiveApprovalMode).toBe('queue');
    expect(res.candidates[0].reason).toContain('Circuit breaker');
  });

  it('filters out noise smaller than min_delta_amount and min_delta_pct', () => {
    const now = new Date('2026-12-05T00:00:00.000Z');
    const item = makeItem({
      market_price: 5.05,
      market_price_usd: 5.05,
      list_price: 5.0,
    });
    const rule = makeRule({
      trigger_type: 'market_delta_pct',
      trigger_config: {
        direction: 'both',
        threshold_pct: 1,
        action: 'match_market',
      },
      guardrails: {
        min_delta_amount: 0.1, // delta is 0.05 < 0.10
        min_delta_pct: 2, // delta is 1% < 2%
        rounding_mode: 'exact',
      },
    });

    const res = evaluateRepricingRules({
      items: [item],
      rules: [rule],
      previousMarketByItemId: {'item-1': 4.9},
      currentMarketByItemId: {'item-1': 5.05},
      now,
    });

    expect(res.candidates).toHaveLength(0);
    expect(res.skippedMinDelta).toBe(1);
  });

  it('resolves priority so lowest priority number wins with a single proposal per item', () => {
    const now = new Date('2026-12-05T00:00:00.000Z');
    const item = makeItem({
      market_price: 20,
      market_price_usd: 20,
      list_price: 20,
    });
    const lowPriorityRule = makeRule({
      id: 'rule-low',
      name: 'Low Priority (-20%)',
      priority: 200,
    });
    const highPriorityRule = makeRule({
      id: 'rule-high',
      name: 'High Priority (-10%)',
      priority: 10,
      trigger_config: {
        tiers: [{days: 30, adjustment_type: 'pct_vs_market', value: -10}],
        base: 'market_price',
      },
    });

    const res = evaluateRepricingRules({
      items: [item],
      rules: [lowPriorityRule, highPriorityRule],
      now,
    });

    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0].ruleId).toBe('rule-high');
    expect(res.candidates[0].proposedPrice).toBe(18);
  });
});

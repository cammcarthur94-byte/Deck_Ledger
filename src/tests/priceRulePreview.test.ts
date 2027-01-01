import {describe, expect, it} from 'vitest';
import {
  buildPreviewBrackets,
  buildPriceRulePreview,
  createPriceRuleEvaluator,
  createRepricingRuleEvaluator,
  deriveBracketBoundaries,
} from '@/src/lib/pricing/priceRulePreview';
import type {PriceRule, RepricingRule} from '@/src/types/domain';

function makeRepricingRule(overrides: Partial<RepricingRule> = {}): RepricingRule {
  return {
    id: 'preview-rule',
    org_id: 'org-1',
    name: 'Preview Rule',
    platform: 'shopify',
    platforms: ['shopify'],
    category: null,
    condition_filter: null,
    language_filter: 'ALL',
    min_market_price: null,
    max_market_price: null,
    skip_non_english: true,
    strategy: 'pct_above',
    adjustment_value: 10,
    min_margin_percent: 0,
    floor_price: 0.25,
    ceiling_price: null,
    rounding_mode: 'exact',
    priority: 100,
    auto_apply: false,
    is_active: true,
    created_at: '',
    updated_at: '',
    ...overrides,
  };
}

function previewForRule(rule: RepricingRule) {
  return buildPriceRulePreview({
    evaluate: createRepricingRuleEvaluator({
      rule,
      platform: 'shopify',
      feeConfigs: [],
      currency: 'USD',
    }),
    currency: 'USD',
  });
}

function makePriceRule(overrides: Partial<PriceRule> = {}): PriceRule {
  return {
    id: 'auto-rule-1',
    org_id: 'org-1',
    name: 'Slow Mover',
    is_active: true,
    priority: 100,
    trigger_type: 'aging_unsold',
    scope: {exclude_bulk: true},
    trigger_config: {
      tiers: [{days: 60, adjustment_type: 'pct_vs_market', value: -20}],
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
      rounding_mode: 'nickel',
    },
    created_at: '',
    updated_at: '',
    ...overrides,
  };
}

describe('priceRulePreview', () => {
  it('uses the live percentage formula for core anchors', () => {
    const preview = previewForRule(
      makeRepricingRule({strategy: 'pct_above', adjustment_value: 10}),
    );

    expect(preview.hasZeroOrNegative).toBe(false);
    expect(preview.samples.map((sample) => sample.label)).toEqual([
      'Bulk',
      'Mid-Tier',
      'High-Value',
    ]);
    expect(preview.samples.map((sample) => sample.marketPrice)).toEqual([0.5, 10, 120]);
    expect(preview.samples.map((sample) => sample.calculatedPrice)).toEqual([0.55, 11, 132]);
    expect(preview.samples.every((sample) => Math.abs(sample.deltaPct - 10) < 0.001)).toBe(
      true,
    );
  });

  it('applies fixed offset and rounding rules', () => {
    const fixed = previewForRule(
      makeRepricingRule({
        strategy: 'flat_above',
        adjustment_value: 2.5,
        floor_price: 0,
        rounding_mode: 'exact',
      }),
    );
    expect(fixed.samples.map((sample) => sample.calculatedPrice)).toEqual([3, 12.5, 122.5]);

    const charm = previewForRule(
      makeRepricingRule({
        strategy: 'pct_above',
        adjustment_value: 15,
        floor_price: 0.25,
        rounding_mode: 'charm',
      }),
    );
    // 10.00 * 1.15 = 11.50 -> charm rounds to 11.49
    expect(charm.samples.find((sample) => sample.label === 'Mid-Tier')?.calculatedPrice).toBe(
      11.49,
    );

    const nearestDollar = previewForRule(
      makeRepricingRule({
        strategy: 'pct_above',
        adjustment_value: 15,
        floor_price: 0.25,
        rounding_mode: 'nearest_dollar',
      }),
    );
    expect(
      nearestDollar.samples.find((sample) => sample.label === 'Mid-Tier')?.calculatedPrice,
    ).toBe(12);
  });

  it('applies floor and ceiling guardrails and marks the guardrail in samples', () => {
    const preview = previewForRule(
      makeRepricingRule({
        strategy: 'pct_below',
        adjustment_value: 50,
        floor_price: 1,
        ceiling_price: 50,
        rounding_mode: 'exact',
      }),
    );

    const [bulk, mid, high] = preview.samples;
    expect(bulk.calculatedPrice).toBe(1);
    expect(bulk.guardrail).toBe('floor');
    expect(mid.calculatedPrice).toBe(5);
    expect(mid.guardrail).toBeNull();
    expect(high.calculatedPrice).toBe(50);
    expect(high.guardrail).toBe('ceiling');
    expect(preview.hasZeroOrNegative).toBe(false);
  });

  it('injects deduplicated sorted boundary prices for tiered brackets', () => {
    const brackets = [
      {label: '< $5', max: 5},
      {label: '$5–$25', min: 5, max: 25},
      {label: '> $25', min: 25},
    ];

    expect(deriveBracketBoundaries(brackets)).toEqual([4.99, 5, 24.99, 25]);

    const preview = buildPriceRulePreview({
      evaluate: (marketPrice) => ({calculatedPrice: marketPrice * 1.1}),
      currency: 'USD',
      brackets,
    });
    const boundarySamples = preview.samples.filter(
      (sample) => sample.label === 'Bracket Edge',
    );
    expect(boundarySamples.map((sample) => sample.marketPrice)).toEqual([
      4.99, 5, 24.99, 25,
    ]);
    expect(boundarySamples.map((sample) => sample.appliedBracket)).toEqual([
      '< $5',
      '$5–$25',
      '$5–$25',
      '> $25',
    ]);
  });

  it('builds ordered threshold brackets so edited thresholds render boundary cards', () => {
    const brackets = buildPreviewBrackets([
      {id: 'ceiling', label: 'Ceiling', value: 50},
      {id: 'floor', label: 'Min floor', value: 5},
      {id: 'ignored', label: 'Ignored', value: 0},
    ]);

    expect(brackets.map((bracket) => bracket.label)).toEqual([
      'Below Min floor',
      'Min floor to Ceiling',
      'At/above Ceiling',
    ]);

    const preview = buildPriceRulePreview({
      evaluate: (marketPrice) => ({calculatedPrice: marketPrice}),
      currency: 'USD',
      brackets,
    });
    const boundaries = preview.samples
      .filter((sample) => sample.label === 'Bracket Edge')
      .map((sample) => sample.marketPrice);
    expect(boundaries).toEqual([4.99, 5, 49.99, 50]);
    expect(boundaries).not.toContain(10);
  });

  it('flags $0.00 and negative outputs and returns a blocking warning', () => {
    const preview = buildPriceRulePreview({
      evaluate: (marketPrice) => ({
        calculatedPrice:
          marketPrice === 0.5 ? 0 : marketPrice === 10 ? -4 : marketPrice,
      }),
      currency: 'USD',
    });

    expect(preview.hasZeroOrNegative).toBe(true);
    expect(preview.samples[0].isInvalid).toBe(true);
    expect(preview.samples[1].isInvalid).toBe(true);
    expect(preview.samples[2].isInvalid).toBe(false);
    expect(preview.warningMessage).toContain('$0.50');
    expect(preview.warningMessage).toContain('minimum floor price');
  });

  it('flags a real fixed-offset rule that drops below $0.00 when no floor is set', () => {
    const preview = previewForRule(
      makeRepricingRule({
        strategy: 'flat_below',
        adjustment_value: 15,
        floor_price: 0,
        rounding_mode: 'exact',
      }),
    );

    expect(preview.hasZeroOrNegative).toBe(true);
    expect(preview.samples[0].isInvalid).toBe(true);
    expect(preview.samples[1].isInvalid).toBe(true);
    expect(preview.warningMessage).toContain('minimum floor price');
  });

  it('previews automatic price rules with the shared trigger and guardrail functions', () => {
    const preview = buildPriceRulePreview({
      evaluate: createPriceRuleEvaluator({
        rule: makePriceRule(),
        currency: 'USD',
        now: new Date('2027-01-01T00:00:00.000Z'),
      }),
      currency: 'USD',
    });

    expect(preview.hasZeroOrNegative).toBe(false);
    expect(preview.samples.map((sample) => sample.calculatedPrice)).toEqual([0.5, 8, 96]);
    expect(preview.samples[0].guardrail).toBe('floor');
  });
});

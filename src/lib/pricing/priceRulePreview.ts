import {
  convertAmount,
  DEFAULT_FX_RATES,
  formatMoney,
  normalizeCurrency,
  type OrgCurrencyContext,
} from '@/src/lib/currency';
import {evaluateRepricingRuleForItem} from '@/src/lib/repricing/engine';
import {
  applyPriceRuleGuardrails,
  evaluateRuleTrigger,
} from '@/src/lib/repricingEngine';
import type {
  InventoryItem,
  MarketplaceListing,
  MarketplacePlatform,
  PlatformFeeConfig,
  PriceRule,
  RepricingRule,
  SupportedCurrency,
} from '@/src/types/domain';

export interface PriceRulePreviewAnchor {
  label: string;
  marketPrice: number;
}

export const DEFAULT_PREVIEW_ANCHORS: readonly PriceRulePreviewAnchor[] = [
  {label: 'Bulk', marketPrice: 0.5},
  {label: 'Mid-Tier', marketPrice: 10},
  {label: 'High-Value', marketPrice: 120},
];

export interface PriceRulePreviewBracket {
  id?: string;
  label?: string;
  min?: number | null;
  max?: number | null;
}

export interface PriceRulePreviewEvaluation {
  calculatedPrice: number;
  appliedBracket?: string;
  guardrail?: 'floor' | 'ceiling' | null;
}

export type PriceRulePreviewEvaluator = (
  marketPrice: number,
) => PriceRulePreviewEvaluation;

export interface PriceRulePreviewSample {
  label: string;
  marketPrice: number;
  calculatedPrice: number;
  deltaPct: number;
  appliedBracket?: string;
  isInvalid: boolean;
  guardrail?: 'floor' | 'ceiling' | null;
}

export interface PriceRulePreviewSummary {
  samples: PriceRulePreviewSample[];
  hasZeroOrNegative: boolean;
  warningMessage?: string;
}

export interface BuildPriceRulePreviewParams {
  evaluate: PriceRulePreviewEvaluator;
  currency?: SupportedCurrency;
  anchors?: readonly PriceRulePreviewAnchor[];
  brackets?: readonly PriceRulePreviewBracket[];
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function bracketLabel(bracket: PriceRulePreviewBracket): string | undefined {
  return bracket.label?.trim() || bracket.id || undefined;
}

function findBracketForPrice(
  brackets: readonly PriceRulePreviewBracket[],
  marketPrice: number,
): PriceRulePreviewBracket | undefined {
  const strictMatch = brackets.find((bracket) => {
    const aboveMin = bracket.min === null || bracket.min === undefined || marketPrice >= bracket.min;
    const belowMax = bracket.max === null || bracket.max === undefined || marketPrice < bracket.max;
    return aboveMin && belowMax;
  });
  if (strictMatch) return strictMatch;
  return brackets.find((bracket) => {
    const aboveMin = bracket.min === null || bracket.min === undefined || marketPrice >= bracket.min;
    const belowMax = bracket.max === null || bracket.max === undefined || marketPrice <= bracket.max;
    return aboveMin && belowMax;
  });
}

/**
 * Returns boundary prices just below and at each bracket threshold, sorted and deduplicated.
 */
export function deriveBracketBoundaries(
  brackets: readonly PriceRulePreviewBracket[] = [],
): number[] {
  const thresholds = new Set<number>();
  for (const bracket of brackets) {
    for (const bound of [bracket.min, bracket.max]) {
      if (typeof bound === 'number' && Number.isFinite(bound) && bound > 0) {
        thresholds.add(round2(bound));
      }
    }
  }

  const boundaries = new Set<number>();
  for (const threshold of thresholds) {
    const below = round2(threshold - 0.01);
    if (below > 0) boundaries.add(below);
    if (threshold > 0) boundaries.add(threshold);
  }
  return Array.from(boundaries).sort((a, b) => a - b);
}

export interface PriceRulePreviewThreshold {
  id: string;
  label: string;
  value?: number | null;
}

/**
 * Builds ordered market-price brackets from positive editable thresholds so the
 * preview renders boundary cards (threshold - 0.01 and threshold) live as the
 * merchant edits those values.
 */
export function buildPreviewBrackets(
  thresholds: readonly PriceRulePreviewThreshold[],
): PriceRulePreviewBracket[] {
  const cleaned: Array<{id: string; label: string; value: number}> = [];
  for (const threshold of thresholds) {
    const id = threshold.id || 'threshold';
    const label = threshold.label || id;
    const value = threshold.value;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
    if (cleaned.some((item) => item.value === value)) continue;
    cleaned.push({id, label, value});
  }
  cleaned.sort((a, b) => a.value - b.value);
  if (cleaned.length === 0) return [];
  const brackets: PriceRulePreviewBracket[] = [
    {id: `below-${cleaned[0].id}`, label: `Below ${cleaned[0].label}`, max: cleaned[0].value},
  ];
  for (let index = 0; index < cleaned.length; index += 1) {
    const current = cleaned[index];
    const next = cleaned[index + 1];
    brackets.push({
      id: `range-${current.id}`,
      label: next
        ? `${current.label} to ${next.label}`
        : `At/above ${current.label}`,
      min: current.value,
      ...(next ? {max: next.value} : {}),
    });
  }
  return brackets;
}

export function buildPriceRulePreview(
  params: BuildPriceRulePreviewParams,
): PriceRulePreviewSummary {
  const currency = normalizeCurrency(params.currency, 'USD');
  const anchors = params.anchors ?? DEFAULT_PREVIEW_ANCHORS;
  const brackets = params.brackets ?? [];

  const toSample = (
    label: string,
    marketPrice: number,
    fallbackBracket?: string,
  ): PriceRulePreviewSample => {
    const evaluation = params.evaluate(marketPrice);
    const calculatedPrice = evaluation.calculatedPrice;
    const isInvalid = !Number.isFinite(calculatedPrice) || calculatedPrice <= 0;
    const deltaPct =
      Number.isFinite(calculatedPrice) && Number.isFinite(marketPrice) && marketPrice > 0
        ? ((calculatedPrice - marketPrice) / marketPrice) * 100
        : 0;
    const sample: PriceRulePreviewSample = {
      label,
      marketPrice,
      calculatedPrice,
      deltaPct,
      isInvalid,
    };
    if (evaluation.appliedBracket ?? fallbackBracket) {
      sample.appliedBracket = evaluation.appliedBracket ?? fallbackBracket;
    }
    if (evaluation.guardrail !== undefined) {
      sample.guardrail = evaluation.guardrail;
    }
    return sample;
  };

  const coreSamples = anchors.map((anchor) =>
    toSample(anchor.label, anchor.marketPrice),
  );
  const anchorPrices = new Set(anchors.map((anchor) => round2(anchor.marketPrice)));
  const boundarySamples = deriveBracketBoundaries(brackets)
    .filter((price) => !anchorPrices.has(round2(price)))
    .map((price) =>
      toSample(
        'Bracket Edge',
        price,
        bracketLabel(findBracketForPrice(brackets, price) ?? {}),
      ),
    );

  const samples = [...coreSamples, ...boundarySamples];
  const invalidSamples = samples.filter((sample) => sample.isInvalid);
  const hasZeroOrNegative = invalidSamples.length > 0;
  const zeroLabel = formatMoney(0, currency) ?? '$0.00';
  const warningMessage = hasZeroOrNegative
    ? `This rule calculates to ${zeroLabel} or less at ${invalidSamples
        .map((sample) => formatMoney(sample.marketPrice, currency) ?? `${sample.marketPrice.toFixed(2)}`)
        .join(', ')}. Adjust your fixed offset or add a minimum floor price so low-value cards don't list at ${zeroLabel}.`
    : undefined;

  return {samples, hasZeroOrNegative, warningMessage};
}

function makePreviewItem(params: {
  marketPrice: number;
  listingCurrency: SupportedCurrency;
  fxRates: OrgCurrencyContext['fxRates'];
  createdAt?: string;
  listPrice?: number;
  costBasis?: number;
}): InventoryItem {
  const now = new Date().toISOString();
  const marketUsd =
    convertAmount(params.marketPrice, params.listingCurrency, 'USD', params.fxRates, 0) ??
    params.marketPrice;
  return {
    id: 'preview-item',
    org_id: 'preview-org',
    sku: 'PREVIEW-001',
    category: 'Pokémon',
    title: 'Preview Card',
    set_name: 'Preview Set',
    card_number: '001',
    condition: 'NM',
    finish: 'holo',
    language: 'EN',
    grading_company: null,
    grade_value: null,
    quantity: 1,
    is_bulk: false,
    cost_basis: params.costBasis ?? 0,
    purchase_cost: null,
    market_price: params.marketPrice,
    market_price_usd: marketUsd,
    source_currency: 'USD',
    list_price: params.listPrice ?? params.marketPrice,
    manual_price_override: false,
    location_id: null,
    location_slot: null,
    image_url: null,
    status: 'in_stock',
    notes: '',
    created_at: params.createdAt ?? now,
    updated_at: now,
  };
}

export interface RepricingRulePreviewEvaluatorParams {
  rule: RepricingRule;
  platform?: MarketplacePlatform;
  feeConfigs?: PlatformFeeConfig[];
  currencyContext?: OrgCurrencyContext;
  currency?: SupportedCurrency;
}

/**
 * Builds a preview evaluator for channel repricing rules using the exact live
 * `evaluateRepricingRuleForItem` formula.
 */
export function createRepricingRuleEvaluator(
  params: RepricingRulePreviewEvaluatorParams,
): PriceRulePreviewEvaluator {
  const {rule, feeConfigs = []} = params;
  const platform: MarketplacePlatform =
    params.platform ?? rule.platform ?? 'ebay';
  const feeConfig = feeConfigs.find((config) => config.platform === platform);
  const ctx: OrgCurrencyContext =
    params.currencyContext ?? {
      baseCurrency: normalizeCurrency(params.currency, 'USD'),
      fxBufferPct: 0,
      fxRates: DEFAULT_FX_RATES,
    };
  const listingCurrency = normalizeCurrency(
    params.currency ?? feeConfig?.currency ?? ctx.baseCurrency,
    'USD',
  );
  const previewCtx: OrgCurrencyContext = {...ctx, fxBufferPct: 0};
  const minFloor = Math.max(0, rule.floor_price || 0);

  return (marketPrice: number) => {
    const now = new Date().toISOString();
    const item = makePreviewItem({
      marketPrice,
      listingCurrency,
      fxRates: previewCtx.fxRates,
      listPrice: marketPrice,
    });
    const listing: MarketplaceListing = {
      id: 'preview-listing',
      org_id: 'preview-org',
      inventory_item_id: item.id,
      connection_id: null,
      platform,
      external_listing_id: null,
      status: 'active',
      currency: listingCurrency,
      listed_price: 0,
      listed_quantity: 1,
      estimated_fees: 0,
      estimated_earnings: 0,
      template_id: null,
      rendered_title: null,
      rendered_description: null,
      rendered_payload: null,
      manual_price_override: false,
      is_price_locked: false,
      last_synced_at: null,
      created_at: now,
      updated_at: now,
    };
    const result = evaluateRepricingRuleForItem({
      rule: {...rule, is_active: true},
      item,
      listing,
      feeConfigs,
      currencyContext: previewCtx,
    });
    const rawProposedPrice = result.rawProposedPrice ?? result.proposedPrice;
    const invalidRawWithoutFloor = rawProposedPrice <= 0 && minFloor <= 0.01;
    return {
      calculatedPrice: invalidRawWithoutFloor ? rawProposedPrice : result.proposedPrice,
      guardrail: invalidRawWithoutFloor ? null : result.guardrail,
    };
  };
}

export interface PriceRulePreviewEvaluatorParams {
  rule: PriceRule;
  currency?: SupportedCurrency;
  costBasis?: number;
  now?: Date;
}

/**
 * Builds a preview evaluator for automatic repricing rules using the exact
 * trigger and guardrail functions used by the live repricing engine.
 */
export function createPriceRuleEvaluator(
  params: PriceRulePreviewEvaluatorParams,
): PriceRulePreviewEvaluator {
  const {rule} = params;
  const now = params.now ?? new Date();
  const triggerConfig = rule.trigger_config;
  const agingTiers =
    rule.trigger_type === 'aging_unsold' && 'tiers' in triggerConfig
      ? triggerConfig.tiers
      : [];
  const maxTierDays = agingTiers.reduce(
    (max, tier) => Math.max(max, Number.isFinite(tier.days) ? tier.days : 0),
    0,
  );
  const ageDays = rule.trigger_type === 'aging_unsold' ? Math.max(1, maxTierDays + 1) : 1;
  const itemCreatedAt = new Date(
    now.getTime() - ageDays * 86_400_000,
  ).toISOString();
  const minFloor =
    rule.guardrails?.min_price_floor && rule.guardrails.min_price_floor > 0
      ? rule.guardrails.min_price_floor
      : 0.01;

  return (marketPrice: number) => {
    let listPrice = marketPrice;
    let previousMarket: number | null = null;

    if (rule.trigger_type === 'market_delta_pct' && 'direction' in triggerConfig) {
      const threshold = Math.abs(Number(triggerConfig.threshold_pct) || 10);
      const direction = triggerConfig.direction ?? 'down';
      if (direction === 'up') {
        previousMarket = marketPrice / Math.max(0.01, 1 + threshold / 100);
      } else {
        previousMarket = Math.max(
          0.01,
          marketPrice / Math.max(0.01, 1 - threshold / 100),
        );
      }
    } else if (rule.trigger_type === 'market_drift' && 'threshold_pct' in triggerConfig) {
      const threshold = Math.abs(Number(triggerConfig.threshold_pct) || 10);
      listPrice = Math.max(0.01, marketPrice * Math.max(0.01, 1 - threshold / 100));
    }

    const item = makePreviewItem({
      marketPrice,
      listingCurrency: normalizeCurrency(params.currency, 'USD'),
      fxRates: DEFAULT_FX_RATES,
      createdAt: itemCreatedAt,
      listPrice,
      costBasis: params.costBasis ?? 0,
    });
    const trigger = evaluateRuleTrigger({
      rule: {...rule, is_active: true},
      item,
      currentMarket: marketPrice,
      previousMarket,
      initialListPrice: marketPrice,
      now,
    });
    const rawProposed = trigger?.rawProposed ?? marketPrice;
    const guardrails = applyPriceRuleGuardrails({
      rule,
      item,
      rawProposed,
    });
    const invalidRawWithoutFloor = rawProposed <= 0 && minFloor <= 0.01;
    return {
      calculatedPrice: invalidRawWithoutFloor
        ? rawProposed
        : guardrails.proposedPrice,
      guardrail: invalidRawWithoutFloor
        ? null
        : guardrails.floorApplied
          ? 'floor'
          : null,
    };
  };
}

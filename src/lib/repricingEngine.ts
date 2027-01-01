import {
  convertAmount,
  DEFAULT_FX_RATES,
  type OrgCurrencyContext,
} from '@/src/lib/currency';
import type {
  AgingUnsoldTriggerConfig,
  InventoryItem,
  MarketDeltaTriggerConfig,
  MarketDriftTriggerConfig,
  PriceRule,
  PriceRuleApprovalMode,
  PriceRuleGuardrails,
  PriceRuleScope,
} from '@/src/types/domain';

const MS_PER_DAY = 86_400_000;

export interface RepricingEvaluationContext {
  items: InventoryItem[];
  rules: PriceRule[];
  /** Optional map of item.id -> previous market price (for market_delta_pct rules). */
  previousMarketByItemId?: Record<string, number | null | undefined>;
  /** Optional map of item.id -> current market price override (e.g. fresh catalog sync). */
  currentMarketByItemId?: Record<string, number | null | undefined>;
  /** Optional map of item.id -> fixed initial list price (when aging base = 'initial_list_price'). */
  initialListPriceByItemId?: Record<string, number | null | undefined>;
  /** Optional org currency context for converting USD market prices to org base_currency. */
  currencyCtx?: OrgCurrencyContext;
  now?: Date;
}

export interface RepricingCandidate {
  inventoryItemId: string;
  ruleId: string;
  ruleName: string;
  oldPrice: number;
  proposedPrice: number;
  marketPriceAtEval: number | null;
  reason: string;
  effectiveApprovalMode: PriceRuleApprovalMode;
  circuitBreakerTriggered: boolean;
}

export interface RepricingEvaluationSummary {
  candidates: RepricingCandidate[];
  skippedIneligible: number;
  skippedCooldown: number;
  skippedNoMatch: number;
  skippedMinDelta: number;
}

export function roundRepriceAmount(
  price: number,
  mode: PriceRuleGuardrails['rounding_mode'] = 'nickel',
): number {
  const safe = Math.max(0.01, price);
  if (mode === 'exact') {
    return Number((Math.round(safe * 100) / 100).toFixed(2));
  }
  if (mode === 'charm') {
    const roundedCents = Math.round(safe * 100) / 100;
    const whole = Math.floor(roundedCents);
    const cents = roundedCents - whole;
    if (whole >= 1 && cents <= 0.55) {
      return Number((whole + 0.49).toFixed(2));
    }
    return Number((whole + 0.99).toFixed(2));
  }
  // Nearest $0.05
  return Number(Math.max(0.05, Math.round(safe * 20) / 20).toFixed(2));
}

export function isItemEligibleForRepricing(
  item: InventoryItem,
  scope: PriceRuleScope = {},
): boolean {
  if (item.deleted_at) return false;
  if (item.manual_price_override) return false;
  if (item.exclude_from_listing) return false;
  const statusStr = String(item.status);
  if (statusStr === 'sold' || statusStr === 'sold_out' || statusStr === 'archived') {
    return false;
  }
  const excludeBulk = scope.exclude_bulk !== false;
  if (excludeBulk && item.is_bulk) return false;
  return true;
}

function itemMatchesScope(
  item: InventoryItem,
  scope: PriceRuleScope,
  currentMarket: number | null,
): boolean {
  if (!isItemEligibleForRepricing(item, scope)) {
    return false;
  }
  if (scope.games && scope.games.length > 0) {
    const itemGame = (item.category ?? '').trim().toLowerCase();
    if (!scope.games.some((g) => g.trim().toLowerCase() === itemGame)) {
      return false;
    }
  }
  if (scope.set_names && scope.set_names.length > 0) {
    const itemSet = (item.set_name ?? '').trim().toLowerCase();
    if (!scope.set_names.some((s) => itemSet.includes(s.trim().toLowerCase()))) {
      return false;
    }
  }
  if (scope.rarities && scope.rarities.length > 0) {
    const itemRarity = (item.rarity ?? '').trim().toLowerCase();
    if (!scope.rarities.some((r) => r.trim().toLowerCase() === itemRarity)) {
      return false;
    }
  }
  if (scope.conditions && scope.conditions.length > 0) {
    const itemCond = (item.condition ?? '').trim().toUpperCase();
    if (!scope.conditions.some((c) => c.trim().toUpperCase() === itemCond)) {
      return false;
    }
  }
  if (
    typeof scope.min_market_price === 'number' &&
    Number.isFinite(scope.min_market_price) &&
    (currentMarket === null || currentMarket < scope.min_market_price)
  ) {
    return false;
  }
  if (
    typeof scope.max_market_price === 'number' &&
    Number.isFinite(scope.max_market_price) &&
    (currentMarket === null || currentMarket > scope.max_market_price)
  ) {
    return false;
  }
  return true;
}

function computeDaysUnsold(item: InventoryItem, now: Date): number {
  const anchorIso = item.listed_at ?? item.created_at;
  const anchorMs = new Date(anchorIso).getTime();
  if (!Number.isFinite(anchorMs)) return 0;
  return Math.max(0, Math.floor((now.getTime() - anchorMs) / MS_PER_DAY));
}

export function evaluateRuleTrigger(params: {
  rule: PriceRule;
  item: InventoryItem;
  currentMarket: number | null;
  previousMarket: number | null;
  initialListPrice: number | null;
  now: Date;
}): {rawProposed: number; reason: string} | null {
  const {rule, item, currentMarket, previousMarket, initialListPrice, now} = params;

  if (rule.trigger_type === 'aging_unsold') {
    const cfg = rule.trigger_config as AgingUnsoldTriggerConfig;
    const tiers = Array.isArray(cfg?.tiers) ? cfg.tiers : [];
    if (tiers.length === 0) return null;

    const daysUnsold = computeDaysUnsold(item, now);
    const matchingTiers = tiers
      .filter((t) => typeof t.days === 'number' && t.days <= daysUnsold)
      .sort((a, b) => b.days - a.days);

    // Pick ONLY the highest matching tier (never stack 30d + 60d)
    const winningTier = matchingTiers[0];
    if (!winningTier) return null;

    const baseMode = cfg.base ?? 'market_price';
    const fixedBase =
      baseMode === 'initial_list_price'
        ? initialListPrice ?? (item.list_price > 0 ? item.list_price : null)
        : currentMarket;

    if (fixedBase === null || !Number.isFinite(fixedBase) || fixedBase <= 0) {
      return null;
    }

    const rawProposed =
      winningTier.adjustment_type === 'flat_vs_market'
        ? fixedBase + winningTier.value
        : fixedBase * (1 + winningTier.value / 100);

    const adjLabel =
      winningTier.adjustment_type === 'flat_vs_market'
        ? `${winningTier.value >= 0 ? '+' : ''}$${winningTier.value.toFixed(2)}`
        : `${winningTier.value >= 0 ? '+' : ''}${winningTier.value}%`;

    return {
      rawProposed,
      reason: `Aging ${daysUnsold}d (matched ${winningTier.days}d+ tier: ${adjLabel} vs ${baseMode === 'initial_list_price' ? 'initial price' : 'market'})`,
    };
  }

  if (rule.trigger_type === 'market_delta_pct') {
    const cfg = rule.trigger_config as MarketDeltaTriggerConfig;
    if (
      currentMarket === null ||
      previousMarket === null ||
      currentMarket <= 0 ||
      previousMarket <= 0
    ) {
      return null;
    }
    const deltaPct = ((currentMarket - previousMarket) / previousMarket) * 100;
    const threshold = Math.abs(cfg.threshold_pct ?? 10);

    const directionMatch =
      cfg.direction === 'down'
        ? deltaPct <= -threshold
        : cfg.direction === 'up'
          ? deltaPct >= threshold
          : Math.abs(deltaPct) >= threshold;

    if (!directionMatch) return null;

    const rawProposed =
      cfg.action === 'pct_vs_market'
        ? currentMarket * (1 + (cfg.value ?? 0) / 100)
        : currentMarket;

    const dirWord = deltaPct < 0 ? 'dropped' : 'rose';
    return {
      rawProposed,
      reason: `Market ${dirWord} ${Math.abs(deltaPct).toFixed(1)}% ($${previousMarket.toFixed(2)} → $${currentMarket.toFixed(2)})`,
    };
  }

  if (rule.trigger_type === 'market_drift') {
    const cfg = rule.trigger_config as MarketDriftTriggerConfig;
    if (currentMarket === null || currentMarket <= 0 || item.list_price <= 0) {
      return null;
    }
    const driftPct = (Math.abs(currentMarket - item.list_price) / currentMarket) * 100;
    const threshold = Math.abs(cfg.threshold_pct ?? 10);
    if (driftPct < threshold) return null;

    const rawProposed =
      cfg.action === 'pct_vs_market'
        ? currentMarket * (1 + (cfg.value ?? 0) / 100)
        : currentMarket;

    return {
      rawProposed,
      reason: `List price drifted ${driftPct.toFixed(1)}% from market ($${currentMarket.toFixed(2)})`,
    };
  }

  return null;
}

export interface PriceRuleGuardrailResult {
  proposedPrice: number;
  floorApplied: boolean;
}

/**
 * Applies the shared automatic price-rule guardrails (floor, cost floor, rounding)
 * to a raw proposed price. Used by both live evaluation and rule previews.
 */
export function applyPriceRuleGuardrails(params: {
  rule: PriceRule;
  item: InventoryItem;
  rawProposed: number;
}): PriceRuleGuardrailResult {
  const {rule, item, rawProposed} = params;
  const guardrails: PriceRuleGuardrails = rule.guardrails ?? {};
  const floor =
    typeof guardrails.min_price_floor === 'number' && guardrails.min_price_floor > 0
      ? guardrails.min_price_floor
      : 0.01;
  const effectiveCost =
    typeof item.purchase_cost === 'number' && item.purchase_cost > 0
      ? item.purchase_cost
      : item.cost_basis > 0
        ? item.cost_basis
        : 0;
  const minMarginPct =
    typeof guardrails.min_margin_over_cost_pct === 'number' &&
    Number.isFinite(guardrails.min_margin_over_cost_pct)
      ? guardrails.min_margin_over_cost_pct
      : null;
  const costFloor =
    effectiveCost > 0 && minMarginPct !== null
      ? effectiveCost * (1 + minMarginPct / 100)
      : 0;

  const clamped = Math.max(rawProposed, floor, costFloor);
  const proposedPrice = roundRepriceAmount(clamped, guardrails.rounding_mode ?? 'nickel');
  return {proposedPrice, floorApplied: clamped > rawProposed};
}

/**
 * Evaluates active repricing rules across inventory items with strict priority
 * resolution (lowest priority number wins; single proposal per item) and
 * ordered safety guardrails.
 */
export function evaluateRepricingRules(
  ctx: RepricingEvaluationContext,
): RepricingEvaluationSummary {
  const now = ctx.now ?? new Date();
  const sortedRules = [...ctx.rules]
    .filter((r) => r.is_active)
    .sort((a, b) => {
      const prioDiff = (a.priority ?? 100) - (b.priority ?? 100);
      if (prioDiff !== 0) return prioDiff;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });

  const candidates: RepricingCandidate[] = [];
  let skippedIneligible = 0;
  let skippedCooldown = 0;
  let skippedNoMatch = 0;
  let skippedMinDelta = 0;

  for (const item of ctx.items) {
    if (!isItemEligibleForRepricing(item, {exclude_bulk: false})) {
      skippedIneligible += 1;
      continue;
    }

    const overrideOrUsdMarket =
      ctx.currentMarketByItemId?.[item.id] ?? item.market_price_usd;
    let currentMarket: number | null = null;
    if (
      typeof overrideOrUsdMarket === 'number' &&
      Number.isFinite(overrideOrUsdMarket) &&
      overrideOrUsdMarket > 0
    ) {
      if (ctx.currencyCtx && ctx.currencyCtx.baseCurrency !== 'USD') {
        currentMarket =
          convertAmount(
            overrideOrUsdMarket,
            'USD',
            ctx.currencyCtx.baseCurrency,
            ctx.currencyCtx.fxRates ?? DEFAULT_FX_RATES,
          ) ?? overrideOrUsdMarket;
      } else {
        currentMarket = overrideOrUsdMarket;
      }
    } else if (
      typeof item.market_price === 'number' &&
      Number.isFinite(item.market_price) &&
      item.market_price > 0
    ) {
      currentMarket = item.market_price;
    }

    const prevMarketRaw = ctx.previousMarketByItemId?.[item.id];
    let previousMarket =
      typeof prevMarketRaw === 'number' && Number.isFinite(prevMarketRaw) && prevMarketRaw > 0
        ? prevMarketRaw
        : null;
    if (
      previousMarket !== null &&
      ctx.currencyCtx &&
      ctx.currencyCtx.baseCurrency !== 'USD'
    ) {
      previousMarket =
        convertAmount(
          previousMarket,
          'USD',
          ctx.currencyCtx.baseCurrency,
          ctx.currencyCtx.fxRates ?? DEFAULT_FX_RATES,
        ) ?? previousMarket;
    }

    const initialRaw = ctx.initialListPriceByItemId?.[item.id];
    const initialListPrice =
      typeof initialRaw === 'number' && Number.isFinite(initialRaw) && initialRaw > 0
        ? initialRaw
        : null;

    let matchedAnyRule = false;
    let blockedByCooldown = false;
    let blockedByMinDelta = false;

    for (const rule of sortedRules) {
      if (!itemMatchesScope(item, rule.scope ?? {}, currentMarket)) {
        continue;
      }

      const guardrails: PriceRuleGuardrails = rule.guardrails ?? {};

      // Guardrail 1: Cooldown days
      const cooldownDays =
        typeof guardrails.cooldown_days === 'number' && guardrails.cooldown_days >= 0
          ? guardrails.cooldown_days
          : 7;
      if (cooldownDays > 0 && item.last_repriced_at) {
        const lastMs = new Date(item.last_repriced_at).getTime();
        if (Number.isFinite(lastMs) && now.getTime() - lastMs < cooldownDays * MS_PER_DAY) {
          blockedByCooldown = true;
          continue;
        }
      }

      const triggerOut = evaluateRuleTrigger({
        rule,
        item,
        currentMarket,
        previousMarket,
        initialListPrice,
        now,
      });
      if (!triggerOut) {
        continue;
      }

      matchedAnyRule = true;

      // Guardrail 2 & 3: Clamp to min_price_floor / cost floor, then apply clean rounding
      const {proposedPrice} = applyPriceRuleGuardrails({
        rule,
        item,
        rawProposed: triggerOut.rawProposed,
      });
      const oldPrice = Number((item.list_price ?? 0).toFixed(2));

      // Guardrail 4: Ignore noise below min_delta_amount AND min_delta_pct
      const minDeltaAmount =
        typeof guardrails.min_delta_amount === 'number' ? guardrails.min_delta_amount : 0.1;
      const minDeltaPct =
        typeof guardrails.min_delta_pct === 'number' ? guardrails.min_delta_pct : 2;
      const absDelta = Math.abs(proposedPrice - oldPrice);
      const absDeltaPct = oldPrice > 0 ? (absDelta / oldPrice) * 100 : 100;

      if (absDelta < 0.01 || (absDelta < minDeltaAmount && absDeltaPct < minDeltaPct)) {
        blockedByMinDelta = true;
        continue;
      }

      // Guardrail 5: Circuit breaker on large single drops
      const maxDropPct =
        typeof guardrails.max_single_drop_pct === 'number' && guardrails.max_single_drop_pct > 0
          ? guardrails.max_single_drop_pct
          : 25;
      const dropPct =
        oldPrice > 0 && proposedPrice < oldPrice
          ? ((oldPrice - proposedPrice) / oldPrice) * 100
          : 0;
      const circuitBreakerTriggered = dropPct > maxDropPct;
      const effectiveApprovalMode: PriceRuleApprovalMode = circuitBreakerTriggered
        ? 'queue'
        : rule.approval_mode ?? 'queue';

      const reason = circuitBreakerTriggered
        ? `${triggerOut.reason} · Circuit breaker: ${dropPct.toFixed(1)}% drop exceeds ${maxDropPct}% limit (forced to queue)`
        : triggerOut.reason;

      candidates.push({
        inventoryItemId: item.id,
        ruleId: rule.id,
        ruleName: rule.name,
        oldPrice,
        proposedPrice,
        marketPriceAtEval: currentMarket,
        reason,
        effectiveApprovalMode,
        circuitBreakerTriggered,
      });
      break; // Lowest priority rule wins — single proposal per item per run
    }

    if (!matchedAnyRule) {
      if (blockedByCooldown) skippedCooldown += 1;
      else skippedNoMatch += 1;
    } else if (
      candidates.length === 0 ||
      candidates[candidates.length - 1].inventoryItemId !== item.id
    ) {
      if (blockedByMinDelta) skippedMinDelta += 1;
      else skippedNoMatch += 1;
    }
  }

  return {
    candidates,
    skippedIneligible,
    skippedCooldown,
    skippedNoMatch,
    skippedMinDelta,
  };
}

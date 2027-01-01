import {
  convertAmount,
  DEFAULT_FX_RATES,
  formatMoney,
  normalizeCurrency,
  resolveItemMarketPriceUsd,
  type OrgCurrencyContext,
} from '@/src/lib/currency';
import {calculatePlatformFees} from '@/src/lib/formatters';
import {normalizeLanguage} from '@/src/lib/scanning/language';
import type {
  InventoryItem,
  MarketplaceListing,
  MarketplacePlatform,
  PlatformFeeConfig,
  RepricingProposal,
  RepricingRoundingMode,
  RepricingRule,
  SupportedCurrency,
} from '@/src/types/domain';

export function applyPriceRounding(
  price: number,
  mode: RepricingRoundingMode = 'charm',
): number {
  const safe = Math.max(0.01, price);
  if (mode === 'exact') {
    return Math.round(safe * 100) / 100;
  }
  if (mode === 'nearest_dollar') {
    return Math.max(1.0, Math.round(safe));
  }
  if (mode === 'quarter') {
    return Math.max(0.25, Math.round(safe * 4) / 4);
  }
  // Charm pricing (.99 or .49)
  const roundedCents = Math.round(safe * 100) / 100;
  const whole = Math.floor(roundedCents);
  const cents = roundedCents - whole;
  if (whole >= 1 && cents <= 0.55) {
    return Number((whole + 0.49).toFixed(2));
  }
  return Number((whole + 0.99).toFixed(2));
}

export function getRulePlatforms(
  rule: RepricingRule,
): Array<MarketplacePlatform | 'manual'> {
  if (rule.platforms && rule.platforms.length > 0) {
    return rule.platforms;
  }
  if (rule.platform) {
    return [rule.platform];
  }
  return [];
}

export function ruleMatchesTarget(
  rule: RepricingRule,
  item: InventoryItem,
  platform: MarketplacePlatform | 'manual',
  marketUsd: number | null,
): boolean {
  if (!rule.is_active) {
    return false;
  }
  const targets = getRulePlatforms(rule);
  if (targets.length > 0 && !targets.includes(platform)) {
    return false;
  }
  if (
    rule.category &&
    rule.category.toLowerCase() !== 'all' &&
    rule.category.toLowerCase() !== item.category.toLowerCase()
  ) {
    return false;
  }
  if (
    rule.set_filter &&
    !item.set_name.toLowerCase().includes(rule.set_filter.trim().toLowerCase())
  ) {
    return false;
  }
  if (
    rule.condition_filter &&
    rule.condition_filter.toLowerCase() !== 'all' &&
    item.condition.toUpperCase() !== rule.condition_filter.toUpperCase()
  ) {
    return false;
  }
  if (rule.language_filter && rule.language_filter.toUpperCase() !== 'ALL') {
    const itemLang = normalizeLanguage(item.language ?? 'EN');
    if (itemLang !== normalizeLanguage(rule.language_filter)) {
      return false;
    }
  }
  if (
    typeof rule.min_market_price === 'number' &&
    Number.isFinite(rule.min_market_price) &&
    (marketUsd === null || marketUsd < rule.min_market_price)
  ) {
    return false;
  }
  if (
    typeof rule.max_market_price === 'number' &&
    Number.isFinite(rule.max_market_price) &&
    (marketUsd === null || marketUsd > rule.max_market_price)
  ) {
    return false;
  }
  return true;
}

export function getRuleSpecificityScore(
  rule: RepricingRule,
  platform: MarketplacePlatform | 'manual',
): number {
  const targets = getRulePlatforms(rule);
  let score = targets.includes(platform) ? 1000 : 0;
  if (rule.category && rule.category.toLowerCase() !== 'all') score += 20;
  if (rule.set_filter) score += 15;
  if (rule.condition_filter && rule.condition_filter.toLowerCase() !== 'all') score += 10;
  if (rule.language_filter && rule.language_filter.toUpperCase() !== 'ALL') score += 10;
  if (typeof rule.min_market_price === 'number') score += 5;
  if (typeof rule.max_market_price === 'number') score += 5;
  return score;
}

export function selectWinningRuleForListing(
  rules: RepricingRule[],
  item: InventoryItem,
  platform: MarketplacePlatform | 'manual',
  marketUsd: number | null,
): RepricingRule | null {
  const matching = rules.filter((r) => ruleMatchesTarget(r, item, platform, marketUsd));
  if (matching.length === 0) {
    return null;
  }
  matching.sort((a, b) => {
    const specDiff =
      getRuleSpecificityScore(b, platform) - getRuleSpecificityScore(a, platform);
    if (specDiff !== 0) {
      return specDiff;
    }
    const prioA = typeof a.priority === 'number' ? a.priority : 100;
    const prioB = typeof b.priority === 'number' ? b.priority : 100;
    if (prioA !== prioB) {
      return prioA - prioB;
    }
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  });
  return matching[0];
}

export interface RepricingEvaluationOutput {
  proposedPrice: number;
  listingCurrency: SupportedCurrency;
  convertedMarketPrice: number | null;
  skippedReason: string | null;
  reasonText: string;
  guardrail?: 'floor' | 'ceiling' | null;
  rawProposedPrice?: number;
}

export function evaluateRepricingRuleForItem(params: {
  rule: RepricingRule;
  item: InventoryItem;
  listing: MarketplaceListing;
  feeConfigs: PlatformFeeConfig[];
  currencyContext?: OrgCurrencyContext;
  hasLanguageSpecificPrice?: boolean;
}): RepricingEvaluationOutput {
  const {rule, item, listing, feeConfigs, currencyContext} = params;
  const feeCfg = feeConfigs.find((f) => f.platform === listing.platform);
  const listingCurrency: SupportedCurrency = normalizeCurrency(
    listing.currency ?? feeCfg?.currency ?? currencyContext?.baseCurrency,
    'USD',
  );
  const fxRates = currencyContext?.fxRates ?? DEFAULT_FX_RATES;
  const fxBufferPct = currencyContext?.fxBufferPct ?? 0;

  if (item.manual_price_override || listing.manual_price_override) {
    return {
      proposedPrice: listing.listed_price,
      listingCurrency,
      convertedMarketPrice: null,
      skippedReason: 'manual_price_override',
      reasonText: 'Skipped: card has Price Locked enabled.',
    };
  }

  const itemLang = normalizeLanguage(item.language ?? 'EN');
  const skipNonEn = rule.skip_non_english ?? true;
  if (
    skipNonEn &&
    itemLang !== 'EN' &&
    itemLang !== 'UNKNOWN' &&
    !params.hasLanguageSpecificPrice
  ) {
    return {
      proposedPrice: listing.listed_price,
      listingCurrency,
      convertedMarketPrice: null,
      skippedReason: 'non_english_unpriced',
      reasonText: `Skipped: ${itemLang} card has no matching language market price.`,
    };
  }

  const marketUsd = resolveItemMarketPriceUsd(item, fxRates);
  if (marketUsd === null || marketUsd <= 0) {
    return {
      proposedPrice: listing.listed_price,
      listingCurrency,
      convertedMarketPrice: null,
      skippedReason: 'null_market_price',
      reasonText: 'Skipped: market_price is missing or zero.',
    };
  }

  // Convert market_price_usd into target listing platform currency BEFORE adjustments & guardrails
  const convertedMarket =
    convertAmount(marketUsd, 'USD', listingCurrency, fxRates, fxBufferPct) ?? marketUsd;

  const feeRate =
    ((rule.fee_percent_override ??
      feeCfg?.percent_fee ??
      (listing.platform === 'ebay' ? 13.25 : 2.9)) /
      100);
  const fixedFee =
    rule.fixed_fee_override ??
    feeCfg?.fixed_fee ??
    (listing.platform === 'ebay' ? 0.4 : 0.3);

  let raw = convertedMarket;
  const adj = Number(rule.adjustment_value) || 0;

  switch (rule.strategy) {
    case 'fee_offset': {
      const targetNetPct = adj > 0 ? adj / 100 : 1;
      const targetNet = convertedMarket * targetNetPct;
      raw = 1 - feeRate > 0 ? (targetNet + fixedFee) / (1 - feeRate) : targetNet + fixedFee;
      break;
    }
    case 'pct_above':
    case 'markup_percent':
      raw = convertedMarket * (1 + adj / 100);
      break;
    case 'pct_below':
    case 'undercut_percent':
      raw = convertedMarket * (1 - adj / 100);
      break;
    case 'flat_above':
      raw = convertedMarket + adj;
      break;
    case 'flat_below':
      raw = convertedMarket - adj;
      break;
    case 'match_market':
    case 'margin_floor':
    default:
      raw = convertedMarket;
      break;
  }

  const rounded = applyPriceRounding(raw, rule.rounding_mode ?? 'charm');

  // Guardrails: min_margin_percent over cost_basis (converted to listing currency if org base differs), floor_price, and optional ceiling_price
  const costBasisCurrency = currencyContext?.baseCurrency ?? listingCurrency;
  const localizedCostBasis =
    item.cost_basis > 0
      ? (convertAmount(item.cost_basis, costBasisCurrency, listingCurrency, fxRates, 0) ?? item.cost_basis)
      : 0;

  const minMarginMultiplier = 1 + Math.max(0, rule.min_margin_percent) / 100;
  const minNetNeeded = localizedCostBasis > 0 ? localizedCostBasis * minMarginMultiplier : 0;
  const marginFloor =
    minNetNeeded > 0 && 1 - feeRate > 0
      ? Number(((minNetNeeded + fixedFee) / (1 - feeRate)).toFixed(2))
      : 0;

  const effectiveFloor = Math.max(0.01, rule.floor_price || 0, marginFloor);
  const floorApplied = rounded < effectiveFloor;
  let clamped = Math.max(effectiveFloor, rounded);
  let ceilingApplied = false;

  if (rule.ceiling_price !== null && rule.ceiling_price !== undefined && rule.ceiling_price > 0) {
    const ceilingBound = Math.max(effectiveFloor, rule.ceiling_price);
    if (clamped > ceilingBound) {
      clamped = ceilingBound;
      ceilingApplied = true;
    }
  }

  clamped = Math.round(clamped * 100) / 100;

  const marketLabel = formatMoney(convertedMarket, listingCurrency) ?? `${listingCurrency} ${convertedMarket.toFixed(2)}`;
  const clampedLabel = formatMoney(clamped, listingCurrency) ?? `${listingCurrency} ${clamped.toFixed(2)}`;

  return {
    proposedPrice: clamped,
    listingCurrency,
    convertedMarketPrice: convertedMarket,
    skippedReason: null,
    reasonText: `${rule.name}: ${marketLabel} market -> ${clampedLabel} (${rule.rounding_mode ?? 'charm'})`,
    guardrail: floorApplied ? 'floor' : ceilingApplied ? 'ceiling' : null,
    rawProposedPrice: raw,
  };
}

export function generateRepricingProposals(params: {
  orgId: string;
  rules: RepricingRule[];
  listings: MarketplaceListing[];
  inventoryItems: InventoryItem[];
  feeConfigs: PlatformFeeConfig[];
  currencyContext?: OrgCurrencyContext;
}): {
  proposals: RepricingProposal[];
  skippedManualOverrideCount: number;
  skippedNullMarketCount: number;
} {
  const now = new Date().toISOString();
  const activeRules = params.rules.filter((r) => r.is_active);
  const proposals: RepricingProposal[] = [];
  let skippedManualOverrideCount = 0;
  let skippedNullMarketCount = 0;

  for (const listing of params.listings) {
    if (listing.status === 'ended' || listing.status === 'sold_out') {
      continue;
    }
    const item = params.inventoryItems.find((i) => i.id === listing.inventory_item_id);
    if (!item) {
      continue;
    }

    const marketUsd = resolveItemMarketPriceUsd(item, params.currencyContext?.fxRates);
    const matchingRule = selectWinningRuleForListing(
      activeRules,
      item,
      listing.platform,
      marketUsd,
    );
    if (!matchingRule) {
      continue;
    }

    const res = evaluateRepricingRuleForItem({
      rule: matchingRule,
      item,
      listing,
      feeConfigs: params.feeConfigs,
      currencyContext: params.currencyContext,
    });

    if (res.skippedReason === 'manual_price_override') {
      skippedManualOverrideCount += 1;
      continue;
    }
    if (
      res.skippedReason === 'null_market_price' ||
      res.skippedReason === 'non_english_unpriced'
    ) {
      skippedNullMarketCount += 1;
      continue;
    }
    if (Math.abs(res.proposedPrice - listing.listed_price) < 0.01) {
      continue;
    }

    const calc = calculatePlatformFees(
      listing.platform,
      res.proposedPrice,
      params.feeConfigs,
    );

    proposals.push({
      id: crypto.randomUUID(),
      org_id: params.orgId,
      rule_id: matchingRule.id,
      listing_id: listing.id,
      inventory_item_id: item.id,
      platform: listing.platform,
      current_price: listing.listed_price,
      proposed_price: res.proposedPrice,
      estimated_fees: calc.estimatedFees,
      estimated_earnings: calc.estimatedEarnings,
      status: matchingRule.auto_apply ? 'applied' : 'pending',
      reason: res.reasonText,
      created_at: now,
      updated_at: now,
    });
  }

  return {
    proposals,
    skippedManualOverrideCount,
    skippedNullMarketCount,
  };
}

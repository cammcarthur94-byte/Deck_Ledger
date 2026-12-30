import {
  convertAmount,
  DEFAULT_FX_RATES,
  resolveItemMarketPriceUsd,
  type OrgCurrencyContext,
} from '@/src/lib/currency';
import {calculatePlatformFees} from '@/src/lib/formatters';
import {
  applyPriceRounding,
  getRulePlatforms,
  ruleMatchesTarget,
} from '@/src/lib/repricing/engine';
import type {
  InventoryItem,
  MarketplaceConnectionSafe,
  MarketplaceListing,
  MarketplacePlatform,
  PlatformFeeConfig,
  PricingSource,
  RepricingRoundingMode,
  RepricingRule,
  SupportedCurrency,
} from '@/src/types/domain';

export type GuardrailFlag =
  | 'missing_market_price'
  | 'floor_clamped'
  | 'ceiling_clamped'
  | 'cost_floor_clamped'
  | 'max_drop_exceeded';

export type ExtendedRoundingMode = RepricingRoundingMode | 'nickel';

export interface CalculateListingPriceParams {
  item: InventoryItem;
  platform: MarketplacePlatform;
  rules: RepricingRule[];
  feeConfigs: PlatformFeeConfig[];
  currencyCtx?: OrgCurrencyContext;
  targetCurrency?: SupportedCurrency;
  listing?: Pick<
    MarketplaceListing,
    'id' | 'listed_price' | 'manual_price_override' | 'is_price_locked'
  > | null;
  listingOverrideRule?: RepricingRule | null;
  globalFloorUsd?: number;
  ceilingPrice?: number | null;
  costFloorMultiplier?: number;
  maxDropPct?: number;
  roundingMode?: ExtendedRoundingMode;
}

export interface CalculateListingPriceResult {
  price: number | null;
  expectedRulePrice: number | null;
  appliedRuleId: string | null;
  pricingSource: PricingSource;
  guardrailFlags: GuardrailFlag[];
  heldForReview: boolean;
}

function roundWithMode(price: number, mode: ExtendedRoundingMode): number {
  if (mode === 'nickel') {
    return Math.max(0.05, Math.round(price * 20) / 20);
  }
  return applyPriceRounding(price, mode);
}

function scoreRuleSpecificity(rule: RepricingRule): number {
  let score = 0;
  if (rule.category && rule.category.toLowerCase() !== 'all') score += 4;
  if (rule.set_filter && rule.set_filter.trim()) score += 8;
  if (rule.condition_filter && rule.condition_filter.toLowerCase() !== 'all') score += 4;
  if (rule.language_filter && rule.language_filter.toUpperCase() !== 'ALL') score += 2;
  if (typeof rule.min_market_price === 'number') score += 2;
  if (typeof rule.max_market_price === 'number') score += 2;
  return score;
}

function isSegmentRule(rule: RepricingRule): boolean {
  return scoreRuleSpecificity(rule) > 0;
}

function computeRawRulePrice(params: {
  rule: RepricingRule;
  marketInChannel: number;
  item: InventoryItem;
  platform: MarketplacePlatform;
  feeConfigs: PlatformFeeConfig[];
}): number {
  const {rule, marketInChannel, item, platform, feeConfigs} = params;
  if (rule.strategy === 'match_market') {
    return Math.max(0.01, marketInChannel);
  }
  if (rule.strategy === 'pct_above' || rule.strategy === 'markup_percent') {
    return Math.max(0.01, marketInChannel * (1 + rule.adjustment_value / 100));
  }
  if (rule.strategy === 'pct_below' || rule.strategy === 'undercut_percent') {
    return Math.max(0.01, marketInChannel * (1 - rule.adjustment_value / 100));
  }
  if (rule.strategy === 'flat_above') {
    return Math.max(0.01, marketInChannel + rule.adjustment_value);
  }
  if (rule.strategy === 'flat_below') {
    return Math.max(0.01, marketInChannel - rule.adjustment_value);
  }
  // margin_floor / fee_offset
  const feeCfg = feeConfigs.find((f) => f.platform === platform);
  const feePct =
    typeof rule.fee_percent_override === 'number'
      ? rule.fee_percent_override
      : feeCfg?.percent_fee ?? 13.25;
  const fixedFee =
    typeof rule.fixed_fee_override === 'number'
      ? rule.fixed_fee_override
      : feeCfg?.fixed_fee ?? 0.3;
  const desiredNet =
    rule.strategy === 'margin_floor' && item.cost_basis > 0
      ? Math.max(marketInChannel, item.cost_basis * (1 + (rule.min_margin_percent ?? 15) / 100))
      : marketInChannel > 0
        ? marketInChannel
        : Math.max(0.25, item.cost_basis * (1 + (rule.min_margin_percent ?? 15) / 100));
  const denom = Math.max(0.1, 1 - feePct / 100);
  const gross = (desiredNet + fixedFee) / denom;
  const calc = calculatePlatformFees(platform, gross, feeConfigs);
  return Math.max(0.01, calc.estimatedEarnings >= 0 ? gross : desiredNet + fixedFee);
}

/**
 * Deterministic pricing-rule engine shared by UI preflight and server/reprice workers.
 * Precedence: Manual Lock > Listing Rule > Segment Rule > Channel Default > Global Floor.
 */
export function calculateListingPrice(
  params: CalculateListingPriceParams,
): CalculateListingPriceResult {
  const {
    item,
    platform,
    rules,
    feeConfigs,
    listing,
    listingOverrideRule,
    globalFloorUsd = 0.25,
    ceilingPrice = null,
    costFloorMultiplier = 0,
    maxDropPct = 0.25,
  } = params;

  const ctx: OrgCurrencyContext = params.currencyCtx ?? {
    baseCurrency: 'USD',
    fxBufferPct: 0,
    fxRates: DEFAULT_FX_RATES,
  };
  const targetCurrency: SupportedCurrency = params.targetCurrency ?? ctx.baseCurrency;
  const guardrailFlags: GuardrailFlag[] = [];

  const isLocked = Boolean(
    listing?.is_price_locked ||
      listing?.manual_price_override ||
      item.manual_price_override,
  );
  const lockedPrice =
    listing?.listed_price && listing.listed_price > 0
      ? listing.listed_price
      : item.list_price > 0
        ? item.list_price
        : null;

  // 1. Manual Price Lock
  if (isLocked && lockedPrice !== null) {
    return {
      price: Number(lockedPrice.toFixed(2)),
      expectedRulePrice: Number(lockedPrice.toFixed(2)),
      appliedRuleId: null,
      pricingSource: 'manual_lock',
      guardrailFlags: [],
      heldForReview: false,
    };
  }

  const usdMarket = resolveItemMarketPriceUsd(item, ctx.fxRates);
  const hasMarketPrice = typeof usdMarket === 'number' && Number.isFinite(usdMarket) && usdMarket > 0;
  const marketInChannel = hasMarketPrice
    ? convertAmount(usdMarket, 'USD', targetCurrency, ctx.fxRates, ctx.fxBufferPct) ?? usdMarket
    : null;

  // Missing / stale market price protection: never default to $0.00
  if (!hasMarketPrice || marketInChannel === null || marketInChannel <= 0) {
    const preserved =
      listing?.listed_price && listing.listed_price > 0
        ? Number(listing.listed_price.toFixed(2))
        : item.list_price > 0
          ? Number(item.list_price.toFixed(2))
          : null;
    return {
      price: preserved,
      expectedRulePrice: null,
      appliedRuleId: null,
      pricingSource: 'missing_price_hold',
      guardrailFlags: ['missing_market_price'],
      heldForReview: true,
    };
  }

  // Determine winning rule by strict precedence:
  // 2. Listing-Specific Rule -> 3. Segment Rule -> 4. Channel Default -> 5. Global Floor
  let winningRule: RepricingRule | null = null;
  let pricingSource: PricingSource = 'global_floor';

  if (listingOverrideRule && listingOverrideRule.is_active) {
    winningRule = listingOverrideRule;
    pricingSource = 'listing_rule';
  } else {
    const matching = rules.filter((r) => ruleMatchesTarget(r, item, platform, usdMarket));
    const segmentMatches = matching
      .filter(isSegmentRule)
      .sort((a, b) => {
        const specDiff = scoreRuleSpecificity(b) - scoreRuleSpecificity(a);
        if (specDiff !== 0) return specDiff;
        return (a.priority ?? 100) - (b.priority ?? 100);
      });

    if (segmentMatches.length > 0) {
      winningRule = segmentMatches[0];
      pricingSource = 'segment_rule';
    } else {
      const channelDefaults = matching
        .filter((r) => !isSegmentRule(r) && getRulePlatforms(r).includes(platform))
        .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
      if (channelDefaults.length > 0) {
        winningRule = channelDefaults[0];
        pricingSource = 'channel_default';
      } else if (matching.length > 0) {
        winningRule = [...matching].sort(
          (a, b) => (a.priority ?? 100) - (b.priority ?? 100),
        )[0];
        pricingSource = 'channel_default';
      }
    }
  }

  let rawPrice = winningRule
    ? computeRawRulePrice({
        rule: winningRule,
        marketInChannel,
        item,
        platform,
        feeConfigs,
      })
    : marketInChannel;

  // Hard safety guardrails: floor, cost floor, ceiling
  const configuredFloor = Math.max(
    globalFloorUsd,
    winningRule?.floor_price ?? 0,
  );
  if (rawPrice < configuredFloor) {
    rawPrice = configuredFloor;
    guardrailFlags.push('floor_clamped');
  }

  if (costFloorMultiplier > 0 && item.cost_basis > 0) {
    const costFloor = item.cost_basis * costFloorMultiplier;
    if (rawPrice < costFloor) {
      rawPrice = costFloor;
      guardrailFlags.push('cost_floor_clamped');
    }
  }

  if (typeof ceilingPrice === 'number' && ceilingPrice > 0 && rawPrice > ceilingPrice) {
    rawPrice = ceilingPrice;
    guardrailFlags.push('ceiling_clamped');
  }

  const roundingMode: ExtendedRoundingMode =
    params.roundingMode ?? winningRule?.rounding_mode ?? 'charm';
  const finalPrice = Number(roundWithMode(rawPrice, roundingMode).toFixed(2));

  // Max single-cycle drop cap (e.g., flag for manual review if drop > 25%)
  let heldForReview = false;
  const currentPrice = listing?.listed_price ?? (item.list_price > 0 ? item.list_price : null);
  if (currentPrice && currentPrice > 0 && finalPrice < currentPrice) {
    const dropPct = (currentPrice - finalPrice) / currentPrice;
    if (dropPct > maxDropPct) {
      guardrailFlags.push('max_drop_exceeded');
      heldForReview = true;
    }
  }

  return {
    price: finalPrice,
    expectedRulePrice: finalPrice,
    appliedRuleId: winningRule?.id ?? null,
    pricingSource,
    guardrailFlags,
    heldForReview,
  };
}

export function buildListingIdempotencyKey(params: {
  orgId: string;
  inventoryItemId: string;
  platform: MarketplacePlatform;
  batchId: string;
}): string {
  return `${params.orgId}:${params.inventoryItemId}:${params.platform}:${params.batchId}`;
}

export interface BulkPreflightItemStatus {
  item: InventoryItem;
  ready: boolean;
  blockers: string[];
  suggestedPricesByPlatform: Partial<Record<MarketplacePlatform, CalculateListingPriceResult>>;
}

export function classifyBulkPreflightItems(params: {
  items: InventoryItem[];
  selectedPlatforms: MarketplacePlatform[];
  connections: MarketplaceConnectionSafe[];
  rules: RepricingRule[];
  feeConfigs: PlatformFeeConfig[];
  currencyCtx?: OrgCurrencyContext;
}): {
  ready: BulkPreflightItemStatus[];
  needsFix: BulkPreflightItemStatus[];
} {
  const {items, selectedPlatforms, rules, feeConfigs, currencyCtx} = params;
  const requiresPhoto = selectedPlatforms.some(
    (p) => p === 'ebay' || p === 'shopify' || p === 'wix',
  );

  const ready: BulkPreflightItemStatus[] = [];
  const needsFix: BulkPreflightItemStatus[] = [];

  for (const item of items) {
    const blockers: string[] = [];
    if (item.quantity <= 0) {
      blockers.push('Zero stock');
    }
    if (!item.set_name?.trim() || !item.card_number?.trim()) {
      blockers.push('Unmapped set or #');
    }
    if (requiresPhoto && !item.image_url) {
      blockers.push('Missing photo');
    }

    const suggestedPricesByPlatform: Partial<
      Record<MarketplacePlatform, CalculateListingPriceResult>
    > = {};
    let hasValidPrice = item.list_price > 0;

    for (const platform of selectedPlatforms) {
      const calc = calculateListingPrice({
        item,
        platform,
        rules,
        feeConfigs,
        currencyCtx,
      });
      suggestedPricesByPlatform[platform] = calc;
      if (calc.price !== null && calc.price > 0 && calc.pricingSource !== 'missing_price_hold') {
        hasValidPrice = true;
      }
    }

    if (!hasValidPrice) {
      blockers.push('Missing price');
    }

    const entry: BulkPreflightItemStatus = {
      item,
      ready: blockers.length === 0,
      blockers,
      suggestedPricesByPlatform,
    };

    if (entry.ready) {
      ready.push(entry);
    } else {
      needsFix.push(entry);
    }
  }

  return {ready, needsFix};
}

export interface PriceDriftListingItem {
  listing: MarketplaceListing;
  item: InventoryItem;
  expectedRulePrice: number;
  appliedRuleId: string | null;
  pricingSource: PricingSource;
  delta: number;
}

export function findPriceDriftListings(params: {
  listings: MarketplaceListing[];
  inventoryItems: InventoryItem[];
  rules: RepricingRule[];
  feeConfigs: PlatformFeeConfig[];
  currencyCtx?: OrgCurrencyContext;
}): PriceDriftListingItem[] {
  const {listings, inventoryItems, rules, feeConfigs, currencyCtx} = params;
  const invMap = new Map(inventoryItems.map((i) => [i.id, i]));
  const drifted: PriceDriftListingItem[] = [];

  for (const listing of listings) {
    if (listing.status !== 'active' && listing.status !== 'draft') continue;
    if (listing.is_price_locked || listing.manual_price_override) continue;
    const item = invMap.get(listing.inventory_item_id);
    if (!item || item.manual_price_override) continue;

    const calc = calculateListingPrice({
      item,
      platform: listing.platform,
      rules,
      feeConfigs,
      currencyCtx,
      targetCurrency: listing.currency ?? currencyCtx?.baseCurrency,
      listing,
    });

    if (
      calc.expectedRulePrice !== null &&
      !calc.heldForReview &&
      Math.abs(listing.listed_price - calc.expectedRulePrice) >= 0.01
    ) {
      drifted.push({
        listing,
        item,
        expectedRulePrice: calc.expectedRulePrice,
        appliedRuleId: calc.appliedRuleId,
        pricingSource: calc.pricingSource,
        delta: Number((calc.expectedRulePrice - listing.listed_price).toFixed(2)),
      });
    }
  }

  return drifted;
}

/**
 * Computes the default intake list_price for a newly scanned, confirmed, or auto-priced
 * card using the workspace's active default Price Rule (with minimum floor).
 * Returns 0 when no valid market price is available.
 */
export function computeDefaultIntakeListPrice(params: {
  item: InventoryItem;
  rules: RepricingRule[];
  feeConfigs: PlatformFeeConfig[];
  currencyCtx?: OrgCurrencyContext;
  preferredPlatform?: MarketplacePlatform;
  globalFloorUsd?: number;
}): number {
  const {
    item,
    rules,
    feeConfigs,
    currencyCtx,
    preferredPlatform = 'ebay',
    globalFloorUsd = 0.25,
  } = params;

  if (item.is_bulk || item.exclude_from_listing || item.manual_price_override) {
    return 0;
  }

  const fxRates = currencyCtx?.fxRates ?? DEFAULT_FX_RATES;
  const usdMarket = resolveItemMarketPriceUsd(item, fxRates);
  if (usdMarket === null || !Number.isFinite(usdMarket) || usdMarket <= 0) {
    return 0;
  }

  const result = calculateListingPrice({
    item: {
      ...item,
      list_price: 0,
      manual_price_override: false,
    },
    platform: preferredPlatform,
    rules,
    feeConfigs,
    currencyCtx,
    globalFloorUsd,
  });

  if (result.price !== null && Number.isFinite(result.price) && result.price > 0) {
    return Number(result.price.toFixed(2));
  }
  return 0;
}

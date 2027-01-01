import {
  convertAmount,
  DEFAULT_FX_RATES,
  resolveItemMarketPriceUsd,
  type OrgCurrencyContext,
} from '@/src/lib/currency';
import {calculatePlatformFees} from '@/src/lib/formatters';
import {
  resolveListingImageUrl,
  type ListingImageOrgSettings,
  type ListingImageSource,
} from '@/src/lib/images/listingImageResolver';
import {
  buildListingIdempotencyKey,
  calculateListingPrice,
} from '@/src/lib/pricing/calculateListingPrice';
import {getRulePlatforms} from '@/src/lib/repricing/engine';
import {
  inventoryItemToTemplateInput,
  renderListingTemplate,
} from '@/src/lib/templates/renderer';
import type {
  InventoryItem,
  ListingBatch,
  ListingTemplate,
  MarketplaceConnectionSafe,
  MarketplaceListing,
  MarketplacePlatform,
  MarketplaceSyncQueueItem,
  PlatformFeeConfig,
  PricingSource,
  RepricingRule,
} from '@/src/types/domain';

export type ListingWizardSortBy =
  | 'recent_added'
  | 'market_desc'
  | 'market_asc'
  | 'name_asc'
  | 'qty_desc';

export type DateWindowPreset = 'all' | 'today' | '7d' | '30d';

export interface ListingWizardCardFilters {
  search: string;
  game: string;
  setName: string;
  condition: string;
  finish: string;
  locationId: string;
  unlistedOnly: boolean;
  minMarketValue: string;
  maxMarketValue: string;
  dateWindow: DateWindowPreset;
  sortBy: ListingWizardSortBy;
}

export const DEFAULT_WIZARD_CARD_FILTERS: ListingWizardCardFilters = {
  search: '',
  game: 'all',
  setName: 'all',
  condition: 'all',
  finish: 'all',
  locationId: 'all',
  unlistedOnly: false,
  minMarketValue: '',
  maxMarketValue: '',
  dateWindow: 'all',
  sortBy: 'recent_added',
};

export type PlatformPriceMode = 'unset' | 'rule' | 'manual';

export interface WizardCardPriceRow {
  item: InventoryItem;
  marketInCurrency: number | null;
  acquisitionCost: number | null;
  price: number | null;
  expectedRulePrice: number | null;
  appliedRuleId: string | null;
  pricingSource: PricingSource;
  isPriceLocked: boolean;
  needsPrice: boolean;
  estFees: number | null;
  estNet: number | null;
  estProfit: number | null;
}

export function getItemMarketInCurrency(
  item: InventoryItem,
  currencyCtx: OrgCurrencyContext,
): number | null {
  const usd = resolveItemMarketPriceUsd(item);
  if (usd == null || !Number.isFinite(usd) || usd <= 0) return null;
  return convertAmount(
    usd,
    'USD',
    currencyCtx.baseCurrency,
    currencyCtx.fxRates ?? DEFAULT_FX_RATES,
  );
}

export function filterAndSortWizardCards(
  items: InventoryItem[],
  listings: MarketplaceListing[],
  filters: ListingWizardCardFilters,
  currencyCtx: OrgCurrencyContext,
  nowMs: number = Date.now(),
): InventoryItem[] {
  const listedItemIds = new Set<string>();
  for (const l of listings) {
    if (l.inventory_item_id && l.status !== 'ended') {
      listedItemIds.add(l.inventory_item_id);
    }
  }

  const searchLower = filters.search.trim().toLowerCase();
  const minVal =
    filters.minMarketValue.trim() === '' ? null : Number(filters.minMarketValue);
  const maxVal =
    filters.maxMarketValue.trim() === '' ? null : Number(filters.maxMarketValue);
  const hasMin = minVal !== null && Number.isFinite(minVal);
  const hasMax = maxVal !== null && Number.isFinite(maxVal);

  let cutoffMs: number | null = null;
  if (filters.dateWindow === 'today') {
    const startOfDay = new Date(nowMs);
    startOfDay.setHours(0, 0, 0, 0);
    cutoffMs = startOfDay.getTime();
  } else if (filters.dateWindow === '7d') {
    cutoffMs = nowMs - 7 * 86_400_000;
  } else if (filters.dateWindow === '30d') {
    cutoffMs = nowMs - 30 * 86_400_000;
  }

  const filtered = items.filter((item) => {
    if (item.deleted_at) return false;
    if (item.quantity <= 0) return false;
    if (filters.unlistedOnly && listedItemIds.has(item.id)) return false;
    if (filters.game !== 'all' && item.category !== filters.game) return false;
    if (filters.setName !== 'all' && item.set_name !== filters.setName) return false;
    if (filters.condition !== 'all' && item.condition !== filters.condition) {
      return false;
    }
    if (filters.finish !== 'all' && item.finish !== filters.finish) return false;
    if (filters.locationId !== 'all' && item.location_id !== filters.locationId) {
      return false;
    }

    if (cutoffMs !== null) {
      const createdMs = Date.parse(item.created_at);
      if (!Number.isFinite(createdMs) || createdMs < cutoffMs) {
        return false;
      }
    }

    if (hasMin || hasMax) {
      const market = getItemMarketInCurrency(item, currencyCtx);
      if (market === null) return false;
      if (hasMin && market < (minVal as number)) return false;
      if (hasMax && market > (maxVal as number)) return false;
    }

    if (searchLower) {
      const haystack = [
        item.title,
        item.set_name,
        item.card_number,
        item.sku,
        item.internal_sku ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(searchLower)) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    if (filters.sortBy === 'recent_added') {
      const diff = Date.parse(b.created_at) - Date.parse(a.created_at);
      if (Number.isFinite(diff) && diff !== 0) return diff;
      return b.id.localeCompare(a.id);
    }
    if (filters.sortBy === 'market_desc' || filters.sortBy === 'market_asc') {
      const ma = getItemMarketInCurrency(a, currencyCtx) ?? -1;
      const mb = getItemMarketInCurrency(b, currencyCtx) ?? -1;
      return filters.sortBy === 'market_desc' ? mb - ma : ma - mb;
    }
    if (filters.sortBy === 'qty_desc') {
      return b.quantity - a.quantity;
    }
    return a.title.localeCompare(b.title);
  });
}

export function getActiveRulesForPlatform(
  platform: MarketplacePlatform,
  rules: RepricingRule[],
): RepricingRule[] {
  return rules.filter(
    (r) => r.is_active && getRulePlatforms(r).includes(platform),
  );
}

export function summarizePricingRule(rule: RepricingRule): string {
  const val = Number(rule.adjustment_value ?? 0);
  if (rule.strategy === 'match_market') {
    return `${rule.name}: Match market`;
  }
  if (rule.strategy === 'pct_above' || rule.strategy === 'markup_percent') {
    return `${rule.name}: Market + ${val}%`;
  }
  if (rule.strategy === 'pct_below' || rule.strategy === 'undercut_percent') {
    return `${rule.name}: Market - ${val}%`;
  }
  if (rule.strategy === 'flat_above') {
    return `${rule.name}: Market + $${val.toFixed(2)}`;
  }
  if (rule.strategy === 'flat_below') {
    return `${rule.name}: Market - $${val.toFixed(2)}`;
  }
  if (rule.strategy === 'margin_floor') {
    return `${rule.name}: Margin floor (${rule.min_margin_percent ?? 15}%)`;
  }
  return `${rule.name}: Fee offset`;
}

export function computePlatformCardPrices(params: {
  items: InventoryItem[];
  platform: MarketplacePlatform;
  mode: PlatformPriceMode;
  rules: RepricingRule[];
  feeConfigs: PlatformFeeConfig[];
  currencyCtx: OrgCurrencyContext;
  manualPrices: Record<string, number | null>;
  lockedItemIds: Set<string>;
}): WizardCardPriceRow[] {
  const {
    items,
    platform,
    mode,
    rules,
    feeConfigs,
    currencyCtx,
    manualPrices,
    lockedItemIds,
  } = params;

  return items.map((item) => {
    const marketInCurrency = getItemMarketInCurrency(item, currencyCtx);
    const rawCost =
      typeof item.purchase_cost === 'number' && item.purchase_cost > 0
        ? item.purchase_cost
        : typeof item.cost_basis === 'number' && item.cost_basis > 0
          ? item.cost_basis
          : null;
    const acquisitionCost = rawCost !== null ? Number(rawCost.toFixed(2)) : null;
    const isLocked = lockedItemIds.has(item.id);
    const manualVal = manualPrices[item.id] ?? null;

    if (isLocked) {
      const validManual =
        manualVal !== null && Number.isFinite(manualVal) && manualVal > 0
          ? Number(manualVal.toFixed(2))
          : null;
      const feeResult =
        validManual !== null
          ? calculatePlatformFees(platform, validManual, feeConfigs)
          : null;
      const estNet = feeResult?.estimatedEarnings ?? null;
      const estProfit =
        estNet !== null
          ? Number((estNet - (acquisitionCost ?? 0)).toFixed(2))
          : null;
      return {
        item,
        marketInCurrency,
        acquisitionCost,
        price: validManual,
        expectedRulePrice: null,
        appliedRuleId: null,
        pricingSource: 'manual_lock',
        isPriceLocked: true,
        needsPrice: validManual === null,
        estFees: feeResult?.estimatedFees ?? null,
        estNet,
        estProfit,
      };
    }

    if (mode === 'rule') {
      const calc = calculateListingPrice({
        item,
        platform,
        rules,
        feeConfigs,
        currencyCtx,
        targetCurrency: currencyCtx.baseCurrency,
      });
      const validPrice =
        calc.price !== null && Number.isFinite(calc.price) && calc.price > 0
          ? Number(calc.price.toFixed(2))
          : null;
      const feeResult =
        validPrice !== null
          ? calculatePlatformFees(platform, validPrice, feeConfigs)
          : null;
      const estNet = feeResult?.estimatedEarnings ?? null;
      const estProfit =
        estNet !== null
          ? Number((estNet - (acquisitionCost ?? 0)).toFixed(2))
          : null;
      return {
        item,
        marketInCurrency,
        acquisitionCost,
        price: validPrice,
        expectedRulePrice: calc.expectedRulePrice,
        appliedRuleId: calc.appliedRuleId,
        pricingSource: calc.pricingSource,
        isPriceLocked: false,
        needsPrice: validPrice === null,
        estFees: feeResult?.estimatedFees ?? null,
        estNet,
        estProfit,
      };
    }

    if (mode === 'manual') {
      const validManual =
        manualVal !== null && Number.isFinite(manualVal) && manualVal > 0
          ? Number(manualVal.toFixed(2))
          : null;
      const feeResult =
        validManual !== null
          ? calculatePlatformFees(platform, validManual, feeConfigs)
          : null;
      const estNet = feeResult?.estimatedEarnings ?? null;
      const estProfit =
        estNet !== null
          ? Number((estNet - (acquisitionCost ?? 0)).toFixed(2))
          : null;
      return {
        item,
        marketInCurrency,
        acquisitionCost,
        price: validManual,
        expectedRulePrice: null,
        appliedRuleId: null,
        pricingSource: 'manual_lock',
        isPriceLocked: false,
        needsPrice: validManual === null,
        estFees: feeResult?.estimatedFees ?? null,
        estNet,
        estProfit,
      };
    }

    // mode === 'unset'
    return {
      item,
      marketInCurrency,
      acquisitionCost,
      price: null,
      expectedRulePrice: null,
      appliedRuleId: null,
      pricingSource: 'channel_default',
      isPriceLocked: false,
      needsPrice: true,
      estFees: null,
      estNet: null,
      estProfit: null,
    };
  });
}

export function buildWizardBatchPayload(params: {
  orgId: string;
  selectedPlatforms: MarketplacePlatform[];
  rowsByPlatform: Record<MarketplacePlatform, WizardCardPriceRow[]>;
  templateIdByPlatform: Record<MarketplacePlatform, string>;
  connections: MarketplaceConnectionSafe[];
  templates: ListingTemplate[];
  feeConfigs: PlatformFeeConfig[];
  currencyCtx: OrgCurrencyContext;
  saveUnpricedAsDraft: boolean;
  orgSettings?: ListingImageOrgSettings | null;
  titleOverridesByPlatform?: Partial<Record<MarketplacePlatform, Record<string, string>>>;
  imageSourceOverridesByItem?: Record<string, ListingImageSource>;
}): {
  batch: ListingBatch;
  listings: MarketplaceListing[];
  jobs: MarketplaceSyncQueueItem[];
  publishedCount: number;
  draftCount: number;
} {
  const {
    orgId,
    selectedPlatforms,
    rowsByPlatform,
    templateIdByPlatform,
    connections,
    templates,
    feeConfigs,
    currencyCtx,
    saveUnpricedAsDraft,
    orgSettings,
    titleOverridesByPlatform,
    imageSourceOverridesByItem,
  } = params;

  const now = new Date().toISOString();
  const batchId = crypto.randomUUID();
  const listings: MarketplaceListing[] = [];
  const jobs: MarketplaceSyncQueueItem[] = [];
  let publishedCount = 0;
  let draftCount = 0;

  for (const platform of selectedPlatforms) {
    const conn = connections.find((c) => c.platform === platform) ?? null;
    const isConnected = conn?.status === 'connected';
    const template =
      templates.find((t) => t.id === templateIdByPlatform[platform]) ??
      templates.find((t) => t.platform === platform && t.is_default) ??
      templates.find((t) => t.platform === platform) ??
      null;

    const rows = rowsByPlatform[platform] ?? [];
    for (const row of rows) {
      const hasValidPrice =
        row.price !== null && Number.isFinite(row.price) && row.price > 0;
      if (!hasValidPrice && !saveUnpricedAsDraft) {
        continue;
      }

      const listingId = crypto.randomUUID();
      const isLiveChannel = isConnected && conn?.mode === 'live';
      const shouldQueueLive = hasValidPrice && isConnected;
      const listingStatus: MarketplaceListing['status'] = shouldQueueLive
        ? isLiveChannel
          ? 'pending'
          : 'active'
        : 'draft';

      if (shouldQueueLive) {
        publishedCount += 1;
      } else {
        draftCount += 1;
      }

      const resolvedPrice = hasValidPrice ? (row.price as number) : 0;
      const fees = calculatePlatformFees(platform, resolvedPrice, feeConfigs);

      const rendered = template
        ? renderListingTemplate(
            template,
            inventoryItemToTemplateInput({
              ...row.item,
              list_price: resolvedPrice,
              source_currency: currencyCtx.baseCurrency,
            }),
          )
        : {
            title: `${row.item.title} - ${row.item.set_name}`,
            description: `${row.item.condition} ${row.item.finish}`.trim(),
            tags: [],
            condition: row.item.condition,
          };

      if (row.item.item_type === 'lot') {
        const lotConfig = (row.item.lot_config ?? {}) as Record<string, unknown>;
        rendered.title = row.item.title;
        if (typeof lotConfig.manifestHtml === 'string' && lotConfig.manifestHtml.trim()) {
          rendered.description = lotConfig.manifestHtml;
        }
        rendered.tags = Array.from(new Set([...(rendered.tags ?? []), 'trading card lot']));
      }
      const titleOverride = titleOverridesByPlatform?.[platform]?.[row.item.id]?.trim();
      if (titleOverride) {
        rendered.title = titleOverride;
      }
      const imageSourceOverride = imageSourceOverridesByItem?.[row.item.id];

      const listing: MarketplaceListing = {
        id: listingId,
        org_id: orgId,
        inventory_item_id: row.item.id,
        platform,
        connection_id: conn?.id ?? null,
        template_id: template?.id ?? null,
        external_listing_id: null,
        status: listingStatus,
        listed_price: resolvedPrice,
        currency: currencyCtx.baseCurrency,
        listed_quantity: Math.max(1, row.item.quantity),
        estimated_fees: fees.estimatedFees,
        estimated_earnings: fees.estimatedEarnings,
        manual_price_override: row.isPriceLocked,
        rendered_title: rendered.title,
        rendered_description: rendered.description,
        rendered_payload: {
          tags: rendered.tags,
          condition: rendered.condition,
        },
        last_synced_at: null,
        applied_rule_id: row.appliedRuleId,
        pricing_source: row.pricingSource,
        is_price_locked: row.isPriceLocked,
        expected_rule_price: row.expectedRulePrice,
        created_at: now,
        updated_at: now,
      };
      listings.push(listing);

      if (shouldQueueLive) {
        const idempotencyKey = buildListingIdempotencyKey({
          orgId,
          inventoryItemId: row.item.id,
          platform,
          batchId,
        });
        jobs.push({
          id: crypto.randomUUID(),
          org_id: orgId,
          connection_id: conn?.id ?? null,
          listing_id: listingId,
          platform,
          operation: 'publish_listing',
          status: 'queued',
          attempts: 0,
          max_attempts: 5,
          next_attempt_at: now,
          last_error: null,
          payload: {
            batch_id: batchId,
            listingId,
            inventoryItemId: row.item.id,
            // Explicit Step 3 photo-source overrides win over stale DB source
            // values in the sync worker.
            ...(imageSourceOverride
              ? {imageSourceOverride, explicitImageUrl: true}
              : {}),
            imageUrl:
              resolveListingImageUrl(
                {
                  ...row.item,
                  listing_image_source:
                    imageSourceOverride ?? row.item.listing_image_source,
                  list_price: resolvedPrice,
                },
                orgSettings,
              ) ?? undefined,
            price: resolvedPrice,
            title: rendered.title,
            description: rendered.description,
            tags: rendered.tags,
            condition: rendered.condition ?? row.item.condition,
            itemAttributes: {
              title: row.item.title,
              cardName: row.item.card_name ?? row.item.title,
              setName: row.item.set_name,
              cardNumber: row.item.collector_number ?? row.item.card_number,
              sku: row.item.sku,
              game: row.item.category,
              category: row.item.category,
              condition: row.item.condition,
              finish: row.item.finish,
              rarity: row.item.rarity ?? null,
              itemType: row.item.item_type ?? 'single',
              lotCardCount: row.item.lot_card_count ?? null,
              lotConfig: row.item.lot_config ?? null,
            },
          },
          batch_id: batchId,
          idempotency_key: idempotencyKey,
          created_at: now,
          updated_at: now,
        });
      }
    }
  }

  const batch: ListingBatch = {
    id: batchId,
    org_id: orgId,
    created_by: null,
    label: `Wizard Batch · ${listings.length} listing${listings.length === 1 ? '' : 's'}`,
    target_channels: selectedPlatforms,
    status: jobs.length > 0 ? 'queued' : 'completed',
    total_jobs: jobs.length,
    published_jobs: 0,
    failed_jobs: 0,
    created_at: now,
    updated_at: now,
  };

  return {
    batch,
    listings,
    jobs,
    publishedCount,
    draftCount,
  };
}

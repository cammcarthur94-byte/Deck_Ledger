import {
  convertAmount,
  DEFAULT_FX_RATES,
  normalizeCurrency,
  type OrgCurrencyContext,
} from '@/src/lib/currency';
import type {
  MarketplacePlatform,
  PlatformFeeConfig,
  StorageLocation,
  SupportedCurrency,
} from '@/src/types/domain';

const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatCurrency(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return currencyFormatter.format(safe);
}

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export const DEFAULT_PLATFORM_FEES: Record<MarketplacePlatform, {percentFee: number; fixedFee: number}> = {
  ebay: {percentFee: 13.25, fixedFee: 0.4},
  shopify: {percentFee: 2.9, fixedFee: 0.3},
  wix: {percentFee: 2.9, fixedFee: 0.3},
  square: {percentFee: 2.9, fixedFee: 0.3},
  mana_pool: {percentFee: 8.5, fixedFee: 0.3},
  woocommerce: {percentFee: 2.9, fixedFee: 0.3},
  tcgplayer: {percentFee: 10.25, fixedFee: 0.3},
  cardmarket: {percentFee: 5.0, fixedFee: 0.0},
};

export const ALL_MARKETPLACE_PLATFORMS: MarketplacePlatform[] = [
  'ebay',
  'shopify',
  'square',
  'wix',
  'tcgplayer',
  'cardmarket',
  'mana_pool',
  'woocommerce',
];

/**
 * Ensures every supported MarketplacePlatform has a PlatformFeeConfig entry,
 * backfilling any missing platforms with DEFAULT_PLATFORM_FEES.
 */
export function ensureAllPlatformFeeConfigs(
  orgId: string,
  existing: PlatformFeeConfig[],
  defaultCurrency: SupportedCurrency = 'USD',
): PlatformFeeConfig[] {
  const byPlatform = new Map<MarketplacePlatform, PlatformFeeConfig>();
  for (const cfg of existing) {
    if (!byPlatform.has(cfg.platform)) {
      byPlatform.set(cfg.platform, cfg);
    }
  }
  const now = new Date().toISOString();
  return ALL_MARKETPLACE_PLATFORMS.map((platform) => {
    const found = byPlatform.get(platform);
    if (found) return found;
    const defaults = DEFAULT_PLATFORM_FEES[platform];
    return {
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `fee-${platform}`,
      org_id: orgId,
      platform,
      currency: defaultCurrency,
      percent_fee: defaults.percentFee,
      fixed_fee: defaults.fixedFee,
      created_at: now,
      updated_at: now,
    };
  });
}

export function calculatePlatformFees(
  platform: MarketplacePlatform,
  price: number,
  feeConfigs?: PlatformFeeConfig[],
  options?: {
    listingCurrency?: SupportedCurrency;
    currencyCtx?: OrgCurrencyContext;
  },
): {estimatedFees: number; estimatedEarnings: number} {
  if (!Number.isFinite(price) || price <= 0) {
    return {estimatedFees: 0, estimatedEarnings: 0};
  }
  const matched = feeConfigs?.find((c) => c.platform === platform);
  const percentFee = matched ? matched.percent_fee : DEFAULT_PLATFORM_FEES[platform].percentFee;
  const rawFixedFee = matched ? matched.fixed_fee : DEFAULT_PLATFORM_FEES[platform].fixedFee;

  const feeCurrency = normalizeCurrency(
    matched?.currency,
    options?.listingCurrency ?? 'USD',
  );
  const targetCurrency = options?.listingCurrency ?? feeCurrency;
  const fixedFee =
    rawFixedFee > 0 && feeCurrency !== targetCurrency
      ? (convertAmount(
          rawFixedFee,
          feeCurrency,
          targetCurrency,
          options?.currencyCtx?.fxRates ?? DEFAULT_FX_RATES,
        ) ?? rawFixedFee)
      : rawFixedFee;

  const estimatedFees = roundCurrency(price * (percentFee / 100) + fixedFee);
  const estimatedEarnings = roundCurrency(Math.max(0, price - estimatedFees));
  return {estimatedFees, estimatedEarnings};
}

export function computeNextPrefix(prefix: string): string {
  const trimmed = prefix.trim();
  if (!trimmed) {
    return 'B';
  }
  const lastChar = trimmed.slice(-1);
  const code = lastChar.charCodeAt(0);
  if (code >= 65 && code < 90) {
    return trimmed.slice(0, -1) + String.fromCharCode(code + 1);
  }
  if (code === 90) {
    return trimmed.slice(0, -1) + 'AA';
  }
  return `${trimmed}-NEXT`;
}

export function formatSlotCode(prefix: string, sequenceNum: number): string {
  return `${prefix}-${String(sequenceNum).padStart(3, '0')}`;
}

export function computeNextLocationSlot(
  locations: StorageLocation[],
  locationId: string,
): {
  targetLocationId: string;
  slotCode: string;
  updatedLocations: StorageLocation[];
  createdLocation?: StorageLocation;
} {
  const current = locations.find((l) => l.id === locationId);
  if (!current) {
    throw new Error('Storage location not found');
  }

  if (current.last_sequence_num < current.max_capacity) {
    const nextSeq = current.last_sequence_num + 1;
    const slotCode = formatSlotCode(current.prefix, nextSeq);
    const now = new Date().toISOString();
    const updatedLocations = locations.map((loc) =>
      loc.id === current.id ? {...loc, last_sequence_num: nextSeq, updated_at: now} : loc,
    );
    return {targetLocationId: current.id, slotCode, updatedLocations};
  }

  const rolloverPrefix = current.next_prefix?.trim() || computeNextPrefix(current.prefix);
  const existingNext = locations.find((l) => l.prefix === rolloverPrefix);

  if (existingNext) {
    return computeNextLocationSlot(locations, existingNext.id);
  }

  const now = new Date().toISOString();
  const createdLocation: StorageLocation = {
    id: crypto.randomUUID(),
    org_id: current.org_id,
    name: `Box ${rolloverPrefix}`,
    prefix: rolloverPrefix,
    zone: current.zone,
    max_capacity: current.max_capacity,
    last_sequence_num: 1,
    next_prefix: computeNextPrefix(rolloverPrefix),
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  return {
    targetLocationId: createdLocation.id,
    slotCode: formatSlotCode(createdLocation.prefix, 1),
    updatedLocations: [...locations, createdLocation],
    createdLocation,
  };
}

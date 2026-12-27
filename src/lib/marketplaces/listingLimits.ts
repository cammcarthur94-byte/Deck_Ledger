import type {MarketplaceChannelSettings} from '@/src/lib/marketplaces/settings';
import type {MarketplaceListing, MarketplacePlatform} from '@/src/types/domain';

export type ListingLimitPeriod = 'weekly' | 'monthly';

export interface ListingLimitCheckResult {
  allowed: boolean;
  used: number;
  limit: number | null;
  period: ListingLimitPeriod;
  remaining: number | null;
  message?: string;
}

const PLATFORM_LABELS: Record<MarketplacePlatform, string> = {
  ebay: 'eBay',
  shopify: 'Shopify',
  square: 'Square',
  wix: 'Wix',
  mana_pool: 'Mana Pool',
  woocommerce: 'WooCommerce',
  tcgplayer: 'TCGplayer',
  cardmarket: 'Cardmarket',
};

/**
 * Returns the start of the active calendar window (`weekly` = Monday 00:00 local,
 * `monthly` = 1st of the current month 00:00 local).
 */
export function getListingWindowStart(period: ListingLimitPeriod, now: Date = new Date()): Date {
  if (period === 'weekly') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    // JS getDay(): 0=Sun, 1=Mon ... 6=Sat -> shift so Monday is 0
    const dayOffset = (start.getDay() + 6) % 7;
    start.setDate(start.getDate() - dayOffset);
    return start;
  }
  return new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
}

/**
 * Counts listings created for `platform` inside the active weekly or monthly window.
 */
export function countListingsInPeriod(
  listings: MarketplaceListing[],
  platform: MarketplacePlatform,
  period: ListingLimitPeriod,
  now: Date = new Date(),
): number {
  const windowStartMs = getListingWindowStart(period, now).getTime();
  const nowMs = now.getTime();
  let count = 0;

  for (const listing of listings) {
    if (listing.platform !== platform) continue;
    const createdMs = Date.parse(listing.created_at);
    if (!Number.isFinite(createdMs)) continue;
    if (createdMs >= windowStartMs && createdMs <= nowMs) {
      count += 1;
    }
  }
  return count;
}

/**
 * Checks whether adding `incomingCount` new listings on `platform` would exceed
 * the channel's configured weekly or monthly listing cap.
 */
export function checkChannelListingLimit(params: {
  platform: MarketplacePlatform;
  existingListings: MarketplaceListing[];
  settings: Partial<MarketplaceChannelSettings> | null | undefined;
  incomingCount?: number;
  isUpdatingExisting?: boolean;
  now?: Date;
}): ListingLimitCheckResult {
  const {
    platform,
    existingListings,
    settings,
    incomingCount = 1,
    isUpdatingExisting = false,
    now = new Date(),
  } = params;

  const period: ListingLimitPeriod =
    settings?.listingLimitPeriod === 'weekly' ? 'weekly' : 'monthly';
  const enabled = Boolean(settings?.listingLimitEnabled);
  const rawLimit = Number(settings?.listingLimitCount ?? 0);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : null;
  const used = countListingsInPeriod(existingListings, platform, period, now);

  if (isUpdatingExisting || !enabled || limit === null) {
    return {
      allowed: true,
      used,
      limit: enabled ? limit : null,
      period,
      remaining: enabled && limit !== null ? Math.max(0, limit - used) : null,
    };
  }

  if (used + incomingCount > limit) {
    const periodNoun = period === 'weekly' ? 'weekly' : 'monthly';
    const windowPhrase = period === 'weekly' ? 'this week' : 'this month';
    return {
      allowed: false,
      used,
      limit,
      period,
      remaining: Math.max(0, limit - used),
      message: `You have reached your designated ${periodNoun} listing limit of ${limit} listings on ${PLATFORM_LABELS[platform]} (${used}/${limit} used ${windowPhrase}).`,
    };
  }

  return {
    allowed: true,
    used,
    limit,
    period,
    remaining: Math.max(0, limit - (used + incomingCount)),
  };
}

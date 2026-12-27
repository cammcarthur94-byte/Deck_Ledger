import {describe, expect, it} from 'vitest';
import {
  checkChannelListingLimit,
  countListingsInPeriod,
} from '@/src/lib/marketplaces/listingLimits';
import type {MarketplaceListing} from '@/src/types/domain';

function makeListing(
  id: string,
  platform: MarketplaceListing['platform'],
  createdAt: string,
): MarketplaceListing {
  return {
    id,
    org_id: 'org-1',
    inventory_item_id: `inv-${id}`,
    connection_id: 'conn-1',
    platform,
    currency: 'USD',
    external_listing_id: `EXT-${id}`,
    status: 'active',
    listed_price: 10,
    listed_quantity: 1,
    estimated_fees: 1.5,
    estimated_earnings: 8.5,
    template_id: null,
    rendered_title: `Card ${id}`,
    rendered_description: 'NM',
    rendered_payload: {},
    last_synced_at: createdAt,
    created_at: createdAt,
    updated_at: createdAt,
  };
}

describe('Channel Listing Limits (Weekly / Monthly Cap)', () => {
  const now = new Date(2026, 11, 16, 12, 0, 0); // Wed Dec 16, 2026 local

  it('allows up to 100 monthly listings and blocks item 101 with designated limit message', () => {
    const decStart = new Date(2026, 11, 2, 10, 0, 0).toISOString();
    const listings99 = Array.from({length: 99}, (_, idx) =>
      makeListing(String(idx + 1), 'ebay', decStart),
    );

    const allow100 = checkChannelListingLimit({
      platform: 'ebay',
      existingListings: listings99,
      settings: {
        listingLimitEnabled: true,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 100,
      },
      now,
    });
    expect(allow100.allowed).toBe(true);
    expect(allow100.used).toBe(99);
    expect(allow100.remaining).toBe(0);

    const listings100 = [...listings99, makeListing('100', 'ebay', decStart)];
    const block101 = checkChannelListingLimit({
      platform: 'ebay',
      existingListings: listings100,
      settings: {
        listingLimitEnabled: true,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 100,
      },
      now,
    });
    expect(block101.allowed).toBe(false);
    expect(block101.used).toBe(100);
    expect(block101.limit).toBe(100);
    expect(block101.message).toContain(
      'You have reached your designated monthly listing limit of 100 listings on eBay (100/100 used this month).',
    );
  });

  it('weekly limit counts only listings created in the current week and ignores prior weeks', () => {
    const lastWeek = new Date(2026, 11, 8, 10, 0, 0).toISOString(); // Tue Dec 8
    const thisWeek = new Date(2026, 11, 15, 10, 0, 0).toISOString(); // Tue Dec 15 (same week as Wed Dec 16)

    const listings = [
      makeListing('old-1', 'ebay', lastWeek),
      makeListing('old-2', 'ebay', lastWeek),
      makeListing('cur-1', 'ebay', thisWeek),
      makeListing('cur-2', 'ebay', thisWeek),
      makeListing('other-channel', 'shopify', thisWeek),
    ];

    expect(countListingsInPeriod(listings, 'ebay', 'weekly', now)).toBe(2);

    const checkAt2 = checkChannelListingLimit({
      platform: 'ebay',
      existingListings: listings,
      settings: {
        listingLimitEnabled: true,
        listingLimitPeriod: 'weekly',
        listingLimitCount: 2,
      },
      now,
    });
    expect(checkAt2.allowed).toBe(false);
    expect(checkAt2.message).toContain('weekly listing limit of 2 listings on eBay (2/2 used this week)');
  });

  it('allows updating an existing listing on the channel even when at the cap', () => {
    const decDate = new Date(2026, 11, 10, 10, 0, 0).toISOString();
    const listings100 = Array.from({length: 100}, (_, idx) =>
      makeListing(String(idx + 1), 'ebay', decDate),
    );

    const result = checkChannelListingLimit({
      platform: 'ebay',
      existingListings: listings100,
      settings: {
        listingLimitEnabled: true,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 100,
      },
      isUpdatingExisting: true,
      now,
    });
    expect(result.allowed).toBe(true);
  });

  it('does not block when listingLimitEnabled is false', () => {
    const decDate = new Date(2026, 11, 10, 10, 0, 0).toISOString();
    const listings150 = Array.from({length: 150}, (_, idx) =>
      makeListing(String(idx + 1), 'ebay', decDate),
    );

    const result = checkChannelListingLimit({
      platform: 'ebay',
      existingListings: listings150,
      settings: {
        listingLimitEnabled: false,
        listingLimitPeriod: 'monthly',
        listingLimitCount: 100,
      },
      now,
    });
    expect(result.allowed).toBe(true);
  });
});

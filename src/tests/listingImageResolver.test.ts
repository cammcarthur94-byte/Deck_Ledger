import {describe, expect, it} from 'vitest';
import {
  pickPublishImageCandidate,
  resolveListingImageSelection,
  resolveListingImageUrl,
} from '@/src/lib/images/listingImageResolver';

const scan = 'https://storage.example.com/card-photos/org-1/scan.webp';
const catalog = 'https://cdn.example.com/catalog.webp';
const watermarked = 'https://storage.example.com/card-photos/org-1/watermarked.webp';

describe('listingImageResolver', () => {
  it('uses scan for auto at or above the threshold when a scan exists', () => {
    expect(
      resolveListingImageUrl(
        {
          listing_image_source: 'auto',
          scan_image_url: scan,
          catalog_image_url: catalog,
          list_price: 20,
        },
        {photoSourceThreshold: 20},
      ),
    ).toBe(scan);
  });

  it('uses catalog for auto below the threshold', () => {
    expect(
      resolveListingImageUrl(
        {
          listing_image_source: 'auto',
          scan_image_url: scan,
          catalog_image_url: catalog,
          list_price: 19.99,
        },
        {photoSourceThreshold: 20},
      ),
    ).toBe(catalog);
  });

  it('supports explicit scan and catalog sources', () => {
    expect(
      resolveListingImageUrl(
        {
          listing_image_source: 'scan',
          scan_image_url: scan,
          catalog_image_url: catalog,
          list_price: 2,
        },
        {photoSourceThreshold: 20},
      ),
    ).toBe(scan);
    expect(
      resolveListingImageUrl(
        {
          listing_image_source: 'catalog',
          scan_image_url: scan,
          catalog_image_url: catalog,
          list_price: 250,
        },
        {photoSourceThreshold: 20},
      ),
    ).toBe(catalog);
  });

  it('falls back to catalog when scan is requested but missing', () => {
    expect(
      resolveListingImageUrl(
        {
          listing_image_source: 'scan',
          catalog_image_url: catalog,
          list_price: 100,
        },
        {photoSourceThreshold: 20},
      ),
    ).toBe(catalog);
  });

  it('prefers watermarked URL only when watermarking is enabled', () => {
    const item = {
      listing_image_source: 'scan' as const,
      scan_image_url: scan,
      catalog_image_url: catalog,
      watermarked_image_url: watermarked,
    };

    expect(resolveListingImageUrl(item, {watermarkEnabled: true})).toBe(watermarked);
    expect(resolveListingImageUrl(item, {watermarkEnabled: false})).toBe(scan);

    const selection = resolveListingImageSelection(item, {watermarkEnabled: true});
    expect(selection.usedWatermarked).toBe(true);
    expect(selection.source).toBe('scan');
  });

  it('supports legacy image_url fallback and rejects data URLs', () => {
    expect(
      resolveListingImageUrl(
        {listing_image_source: 'catalog', image_url: catalog},
        {photoSourceThreshold: 20},
      ),
    ).toBe(catalog);
    expect(
      resolveListingImageUrl(
        {listing_image_source: 'scan', image_url: 'data:image/jpeg;base64,abc'},
        {photoSourceThreshold: 20},
      ),
    ).toBeNull();
  });

  it('prefers an explicit wizard override over the stale DB-resolved image', () => {
    expect(pickPublishImageCandidate(scan, catalog, false)).toBe(scan);
    expect(pickPublishImageCandidate(scan, catalog, true)).toBe(catalog);
    expect(pickPublishImageCandidate(null, catalog, true)).toBe(catalog);
    expect(pickPublishImageCandidate(scan, '', true)).toBe(scan);
    expect(pickPublishImageCandidate(null, '', true)).toBeUndefined();
  });

  it('does not watermark catalog-only items', () => {
    const selection = resolveListingImageSelection(
      {
        listing_image_source: 'scan',
        catalog_image_url: catalog,
        watermarked_image_url: watermarked,
      },
      {watermarkEnabled: true},
    );
    expect(selection.url).toBe(catalog);
    expect(selection.usedWatermarked).toBe(false);
  });
});

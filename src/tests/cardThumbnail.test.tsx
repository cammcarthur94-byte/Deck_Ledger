// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, describe, expect, it} from 'vitest';
import {CardThumbnail} from '@/src/components/ui/CardThumbnail';
import {loadTenantWorkspace} from '@/src/lib/workspaceDb';

function mount(ui: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('CardThumbnail', () => {
  it('renders the catalog image first when prefer="catalog" and sets referrerPolicy="no-referrer"', () => {
    const {container, unmount} = mount(
      <CardThumbnail
        catalogImageUrl="https://cdn.example.com/catalog.webp"
        listingImageUrl="https://cdn.example.com/listing.webp"
        watermarkedImageUrl="https://cdn.example.com/watermarked.webp"
        scanImageUrl="https://cdn.example.com/scan.webp"
        prefer="catalog"
        alt="Pikachu ex"
      />,
    );
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://cdn.example.com/catalog.webp');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(img?.getAttribute('loading')).toBe('lazy');
    unmount();
  });

  it('falls back to the next valid URL when the first URL errors', async () => {
    const {container, unmount} = mount(
      <CardThumbnail
        catalogImageUrl="https://expired.example.com/expired-signed.jpg"
        listingImageUrl="https://cdn.example.com/listing.webp"
        scanImageUrl="https://cdn.example.com/scan.webp"
        prefer="catalog"
        alt="Charizard ex"
      />,
    );
    const firstImg = container.querySelector('img');
    expect(firstImg?.getAttribute('src')).toBe(
      'https://expired.example.com/expired-signed.jpg',
    );

    await act(async () => {
      firstImg?.dispatchEvent(new Event('error', {bubbles: true}));
    });

    const secondImg = container.querySelector('img');
    expect(secondImg).not.toBeNull();
    expect(secondImg?.getAttribute('src')).toBe('https://cdn.example.com/listing.webp');
    expect(container.querySelector('[data-testid="card-thumbnail-placeholder"]')).toBeNull();
    unmount();
  });

  it('shows the placeholder only when all candidates are missing or fail', async () => {
    const missing = mount(
      <CardThumbnail catalogImageUrl={null} scanImageUrl="http://insecure.example.com/a.jpg" alt="No image" />,
    );
    expect(missing.container.querySelector('img')).toBeNull();
    expect(
      missing.container.querySelector('[data-testid="card-thumbnail-placeholder"]'),
    ).not.toBeNull();
    missing.unmount();

    const failing = mount(
      <CardThumbnail
        catalogImageUrl="https://broken.example.com/a.jpg"
        scanImageUrl="https://broken.example.com/b.jpg"
        alt="All broken"
      />,
    );
    await act(async () => {
      failing.container
        .querySelector('img')
        ?.dispatchEvent(new Event('error', {bubbles: true}));
    });
    const second = failing.container.querySelector('img');
    expect(second?.getAttribute('src')).toBe('https://broken.example.com/b.jpg');
    await act(async () => {
      second?.dispatchEvent(new Event('error', {bubbles: true}));
    });
    expect(failing.container.querySelector('img')).toBeNull();
    expect(
      failing.container.querySelector('[data-testid="card-thumbnail-placeholder"]'),
    ).not.toBeNull();
    failing.unmount();
  });

  it('falls back to the TCGplayer CDN URL when stored image URLs fail and a tcgplayerId exists', async () => {
    const {container, unmount} = mount(
      <CardThumbnail
        catalogImageUrl="https://broken.example.com/a.jpg"
        tcgplayerId="123456"
        alt="Rayquaza EX"
      />,
    );
    await act(async () => {
      container.querySelector('img')?.dispatchEvent(new Event('error', {bubbles: true}));
    });
    const fallback = container.querySelector('img');
    expect(fallback?.getAttribute('src')).toBe(
      'https://tcgplayer-cdn.tcgplayer.com/product/123456_in_200x200.jpg',
    );
    unmount();
  });

  it('hydrates catalog_image_url onto listings even when listing image_url is null or expired', async () => {
    const catalogUrl = 'https://cdn.example.com/cards/card-1.jpg';
    const expiredSignedUrl =
      'https://project.supabase.co/storage/v1/object/sign/card-photos/org-1/card-1.webp?token=expired';
    const inventoryItem = {
      id: 'inv-1',
      org_id: 'org-1',
      sku: 'PKM-001',
      category: 'Pokemon',
      title: 'Pikachu ex',
      card_name: 'Pikachu ex',
      set_name: 'Surging Sparks',
      card_number: '001',
      condition: 'NM',
      finish: 'holo',
      quantity: 1,
      status: 'in_stock',
      item_type: 'single',
      listing_image_source: 'auto',
      image_url: expiredSignedUrl,
      scan_image_url: null,
      watermarked_image_url: null,
      catalog_image_url: catalogUrl,
      notes: '',
      created_at: '2027-01-01T00:00:00.000Z',
      updated_at: '2027-01-01T00:00:00.000Z',
      deleted_at: null,
    };
    const listings = [
      {
        id: 'lst-null',
        org_id: 'org-1',
        inventory_item_id: 'inv-1',
        connection_id: 'conn-1',
        platform: 'shopify',
        external_listing_id: 'SHOP-1',
        status: 'active',
        currency: 'USD',
        listed_price: 25,
        listed_quantity: 1,
        estimated_fees: 1,
        estimated_earnings: 24,
        image_url: null,
        created_at: '2027-01-01T00:00:00.000Z',
        updated_at: '2027-01-01T00:00:00.000Z',
      },
      {
        id: 'lst-expired',
        org_id: 'org-1',
        inventory_item_id: 'inv-1',
        connection_id: 'conn-2',
        platform: 'ebay',
        external_listing_id: 'EBAY-1',
        status: 'active',
        currency: 'USD',
        listed_price: 26,
        listed_quantity: 1,
        estimated_fees: 2,
        estimated_earnings: 24,
        image_url: expiredSignedUrl,
        created_at: '2027-01-01T00:00:00.000Z',
        updated_at: '2027-01-01T00:00:00.000Z',
      },
    ];
    const tables: Record<string, unknown> = {
      organizations: {
        id: 'org-1',
        name: 'Cobalt Crown Cards',
        base_currency: 'USD',
        currency: 'USD',
        settings: {},
      },
      inventory_items: [inventoryItem],
      marketplace_listings: listings,
    };
    const fakeSupabase = {
      from(table: string) {
        const rows = tables[table] ?? [];
        const builder = {
          select: () => builder,
          eq: () => builder,
          is: () => builder,
          in: () => builder,
          order: () => builder,
          limit: () => builder,
          single: async () => ({
            data: table === 'organizations' ? rows : (rows as unknown[])[0] ?? null,
            error: null,
          }),
          then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
            Promise.resolve({
              data: table === 'organizations' ? undefined : rows,
              error: null,
            }).then(resolve, reject),
        };
        return builder;
      },
    };
    const workspace = await loadTenantWorkspace('org-1', fakeSupabase as never);
    expect(workspace.marketplaceListings).toHaveLength(2);
    const nullListing = workspace.marketplaceListings.find((l) => l.id === 'lst-null');
    const expiredListing = workspace.marketplaceListings.find((l) => l.id === 'lst-expired');
    expect(nullListing?.inventory_catalog_image_url).toBe(catalogUrl);
    expect(expiredListing?.inventory_catalog_image_url).toBe(catalogUrl);
  });
});

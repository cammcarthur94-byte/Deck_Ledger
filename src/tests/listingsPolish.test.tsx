// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {SellingViews} from '@/src/components/views/SellingViews';
import type {TenantWorkspace} from '@/src/types/domain';

function makeListingsWorkspace(): TenantWorkspace {
  const now = '2026-12-28T12:00:00.000Z';
  return {
    organization: {
      id: 'org-1',
      name: 'Maple Card Shop',
      slug: 'maple-card-shop',
      base_currency: 'CAD',
      fx_rates_json: {USD: 1, CAD: 1.38, EUR: 0.92},
      fx_buffer_pct: 2,
      created_at: now,
      updated_at: now,
    } as TenantWorkspace['organization'],
    members: [],
    storageLocations: [],
    inventoryItems: [
      {
        id: 'inv-cad-ok',
        org_id: 'org-1',
        sku: 'PKM-PRE-161',
        category: 'Pokémon',
        title: 'Umbreon ex SIR',
        set_name: 'Prismatic Evolutions',
        card_number: '161/131',
        condition: 'NM',
        finish: 'Holo',
        grading_company: null,
        grade_value: null,
        quantity: 1,
        is_bulk: false,
        cost_basis: 480,
        market_price: 825,
        market_price_usd: 825,
        source_currency: 'USD',
        list_price: 1126.49,
        location_id: null,
        location_slot: 'A-049',
        image_url: null,
        tcgplayer_id: '599999',
        status: 'listed',
        notes: '',
        manual_price_override: true,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'inv-outlier',
        org_id: 'org-1',
        sku: 'MTG-MH3-224',
        category: 'Magic: The Gathering',
        title: 'Ulamog, the Defiler',
        set_name: 'Modern Horizons 3',
        card_number: '224',
        condition: 'NM',
        finish: 'Foil',
        grading_company: null,
        grade_value: null,
        quantity: 1,
        is_bulk: false,
        cost_basis: 24,
        market_price: 42.5,
        market_price_usd: 42.5,
        source_currency: 'USD',
        list_price: 120,
        location_id: null,
        location_slot: 'A-050',
        image_url: null,
        tcgplayer_id: '544444',
        status: 'listed',
        notes: '',
        created_at: now,
        updated_at: now,
      },
    ],
    marketplaceConnections: [],
    marketplaceListings: [
      {
        id: 'lst-3',
        org_id: 'org-1',
        inventory_item_id: 'inv-outlier',
        connection_id: null,
        platform: 'shopify',
        external_listing_id: null,
        status: 'pending',
        currency: 'CAD',
        listed_price: 59.82,
        listed_quantity: 1,
        estimated_fees: 2,
        estimated_earnings: 57.82,
        template_id: null,
        rendered_title: 'Ulamog raw',
        rendered_description: '',
        rendered_payload: null,
        last_synced_at: now,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'lst-1',
        org_id: 'org-1',
        inventory_item_id: 'inv-cad-ok',
        connection_id: null,
        platform: 'ebay',
        external_listing_id: 'EB-1001',
        status: 'active',
        currency: 'CAD',
        listed_price: 1161.27,
        listed_quantity: 1,
        estimated_fees: 150,
        estimated_earnings: 1011.27,
        template_id: null,
        rendered_title: 'Old inconsistent title',
        rendered_description: '',
        rendered_payload: null,
        manual_price_override: true,
        last_synced_at: now,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'lst-2',
        org_id: 'org-1',
        inventory_item_id: 'inv-outlier',
        connection_id: null,
        platform: 'shopify',
        external_listing_id: 'SH-2002',
        status: 'active',
        currency: 'CAD',
        listed_price: 120,
        listed_quantity: 1,
        estimated_fees: 5,
        estimated_earnings: 115,
        template_id: null,
        rendered_title: 'Ulamog raw',
        rendered_description: '',
        rendered_payload: null,
        last_synced_at: now,
        created_at: now,
        updated_at: now,
      },
    ],
    listingTemplates: [],
    orders: [],
    orderItems: [],
    platformFeeConfigs: [],
    repricingRules: [
      {
        id: 'rule-floor',
        org_id: 'org-1',
        name: 'Penny / Bulk Floor (< $1.00)',
        category: 'all',
        strategy: 'match_market',
        adjustment_value: 0,
        floor_price: 0.5,
        ceiling_price: null,
        rounding_mode: 'exact',
        priority: 100,
        is_active: true,
        created_at: now,
        updated_at: now,
      },
    ],
    repricingProposals: [],
    syncQueue: [],
    activityLog: [],
    buylistSessions: [],
  } as unknown as TenantWorkspace;
}

describe('Listings page polish & CAD/USD currency fix', () => {
  it('avoids false 41% above warning on CAD listing vs USD market price, shows compact pill on genuine outlier, and normalizes titles', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          <ToastProvider>
            <SellingViews
              view="listings"
              workspace={makeListingsWorkspace()}
              categories={['Pokémon', 'Magic: The Gathering']}
              onOpenTemplatesFromMarketplaces={vi.fn()}
              onUpdateListingPrice={vi.fn(async () => {})}
              onCreateMultiChannelListings={vi.fn(async () => {})}
              onSimulateOrder={vi.fn(async () => {})}
              onUpdateOrderStatus={vi.fn(async () => {})}
              onUpdateFeeConfig={vi.fn(async () => {})}
              onSaveRepricingRule={vi.fn(async () => {})}
              onDeleteRepricingRule={vi.fn(async () => {})}
              onRunRepricing={vi.fn(async () => ({
                generated: 0,
                skippedManual: 0,
                skippedNullMarket: 0,
              }))}
              onApproveProposal={vi.fn(async () => {})}
              onRejectProposal={vi.fn(async () => {})}
              onClearManualOverride={vi.fn(async () => {})}
              onToggleConnection={vi.fn(async () => {})}
              onAddConnection={vi.fn(async () => {})}
              onRemoveConnection={vi.fn(async () => {})}
              onSaveConnectionSettings={vi.fn(async () => {})}
              onOpenPriceRules={vi.fn()}
              onConnectOAuth={vi.fn(async () => {})}
              onConnectCredentials={vi.fn(async () => {})}
              onVerifyConnections={vi.fn(async () => [])}
              onRetrySyncJob={vi.fn(async () => {})}
              onSaveTemplate={vi.fn(async () => {})}
              onDeleteTemplate={vi.fn(async () => {})}
              onSetDefaultTemplate={vi.fn(async () => {})}
            />
          </ToastProvider>,
        );
      });

      const text = container.textContent ?? '';
      // 1. No false 41% warning for Umbreon ex SIR (CA$1,161.27 vs CAD-converted CA$1,161.27)
      expect(text).not.toContain('41%');
      expect(text).not.toContain('above your other copies');

      // 2. Genuine outlier (Ulamog CA$120 vs ~CA$59.82) shows compact pill
      expect(text).toContain('vs. Market');

      // 3. Helper sentence moved out of top bar into Listed Price ? tooltip
      expect(text).not.toContain(
        'Editing a price here sets Price Locked so automated rules never overwrite your hand-picked price.',
      );
      const helpIcon = container.querySelector(
        '[aria-label*="Editing a price here sets Price Locked"]',
      );
      expect(helpIcon).toBeTruthy();

      // 4. Normalized titles (no parenthetical condition/finish) & Showing X of Y listings
      expect(text).toContain('Umbreon ex SIR — Prismatic Evolutions #161/131');
      expect(text).toContain('Ulamog, the Defiler — Modern Horizons 3 #224');
      expect(text).not.toContain('(NM Holo)');
      expect(text).not.toContain('(NM Foil)');
      expect(text).toContain('Showing 3 of 3 listings');

      // 4b. Search placeholder fits without truncation
      const searchInput = container.querySelector(
        'input[aria-label="Search listings..."]',
      ) as HTMLInputElement | null;
      expect(searchInput).toBeTruthy();

      // 4c. Pending listing without a live URL still exposes a Details button
      const detailsButtons = Array.from(container.querySelectorAll('button')).filter(
        (b) => b.textContent?.trim() === 'Details',
      );
      expect(detailsButtons.length).toBeGreaterThan(0);
      act(() => {
        detailsButtons[0].click();
      });
      expect(container.textContent).toContain('Listing details');

      // 5. Catalog image fallback populated from tcgplayer_id
      const imgs = Array.from(container.querySelectorAll('img'));
      expect(imgs.some((img) => img.src.includes('599999'))).toBe(true);

      // 6. CA$ prefix on Listed Price & Price Locked caption
      expect(text).toContain('CA$');
      expect(text).toContain('Price Locked');

      // 7. Filters start collapsed; expanding reveals All Channels / All Statuses / All Languages
      const showFiltersBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Show Filters'),
      );
      expect(showFiltersBtn).toBeTruthy();

      act(() => {
        showFiltersBtn?.click();
      });

      expect(container.textContent).toContain('All Channels');
      expect(container.textContent).toContain('All Statuses');
      expect(container.textContent).toContain('All Languages');
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });
});

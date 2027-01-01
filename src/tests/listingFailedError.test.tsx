// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {SellingViews} from '@/src/components/views/SellingViews';
import type {TenantWorkspace} from '@/src/types/domain';

function makeFailedListingWorkspace(): TenantWorkspace {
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
    },
    members: [],
    storageLocations: [],
    inventoryItems: [
      {
        id: 'inv-1',
        org_id: 'org-1',
        sku: 'PKM-001',
        category: 'Pokémon',
        title: 'Umbreon ex SIR',
        set_name: 'Prismatic Evolutions',
        card_number: '161/131',
        condition: 'NM',
        finish: 'Holo',
        quantity: 1,
        is_bulk: false,
        cost_basis: 100,
        market_price: 120,
        market_price_usd: 120,
        source_currency: 'USD',
        list_price: 150,
        location_id: null,
        location_slot: null,
        image_url: null,
        status: 'listed',
        notes: '',
        manual_price_override: true,
        created_at: now,
        updated_at: now,
      },
    ],
    marketplaceConnections: [],
    marketplaceListings: [
      {
        id: 'lst-failed',
        org_id: 'org-1',
        inventory_item_id: 'inv-1',
        connection_id: null,
        platform: 'shopify',
        external_listing_id: null,
        status: 'failed',
        currency: 'CAD',
        listed_price: 150,
        listed_quantity: 1,
        estimated_fees: 5,
        estimated_earnings: 145,
        template_id: null,
        rendered_title: 'Umbreon ex SIR',
        rendered_description: '',
        rendered_payload: null,
        manual_price_override: true,
        last_error: 'Shopify rejected: missing variant SKU',
        last_synced_at: null,
        created_at: now,
        updated_at: now,
      },
    ],
    listingTemplates: [],
    orders: [],
    orderItems: [],
    platformFeeConfigs: [],
    repricingRules: [],
    repricingProposals: [],
    syncQueue: [],
    activityLog: [],
    buylistSessions: [],
  } as unknown as TenantWorkspace;
}

describe('Failed listing error visibility', () => {
  it('shows last_error with accessible Details and Retry controls', async () => {
    const onUpdateListingPrice = vi.fn(async () => {});
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          <ToastProvider>
            <SellingViews
              view="listings"
              workspace={makeFailedListingWorkspace()}
              categories={['Pokémon']}
              onOpenTemplatesFromMarketplaces={vi.fn()}
              onUpdateListingPrice={onUpdateListingPrice}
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
              onConnectOAuth={vi.fn(async () => {})}
              onVerifyConnections={vi.fn(async () => [])}
              onRetrySyncJob={vi.fn(async () => {})}
              onSaveTemplate={vi.fn(async () => {})}
              onDeleteTemplate={vi.fn(async () => {})}
              onSetDefaultTemplate={vi.fn(async () => {})}
            />
          </ToastProvider>,
        );
      });

      expect(container.textContent).toContain('Shopify rejected: missing variant SKU');
      const detailsButtons = Array.from(container.querySelectorAll('button')).filter(
        (button) => button.textContent?.trim() === 'Details',
      );
      const retryButtons = Array.from(container.querySelectorAll('button')).filter(
        (button) => button.textContent?.trim() === 'Retry',
      );
      expect(detailsButtons.length).toBeGreaterThan(0);
      expect(retryButtons.length).toBeGreaterThan(0);

      await act(async () => {
        retryButtons[0].click();
        await Promise.resolve();
      });
      expect(onUpdateListingPrice).toHaveBeenCalledWith(
        expect.objectContaining({id: 'lst-failed'}),
        150,
      );
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});

// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {CreateListingWizard} from '@/src/components/CreateListingWizard';
import type {OrgCurrencyContext} from '@/src/lib/currency';
import type {
  InventoryItem,
  MarketplaceConnectionSafe,
  PlatformFeeConfig,
} from '@/src/types/domain';

const CURRENCY_CTX: OrgCurrencyContext = {
  baseCurrency: 'CAD',
  fxRates: {USD: 1, CAD: 1.4, EUR: 0.92},
  fxBufferPct: 0,
};

const FEE_CONFIGS: PlatformFeeConfig[] = [
  {
    id: 'fee-ebay',
    org_id: 'org-1',
    platform: 'ebay',
    percent_fee: 13.25,
    fixed_fee: 0.3,
    created_at: '2026-12-29T00:00:00Z',
    updated_at: '2026-12-29T00:00:00Z',
  },
];

const CONNECTIONS: MarketplaceConnectionSafe[] = [
  {
    id: 'conn-ebay',
    org_id: 'org-1',
    platform: 'ebay',
    status: 'connected',
    account_label: 'eBay Store',
    external_store_id: null,
    mode: 'live',
    token_expires_at: null,
    last_synced_at: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
];

const ITEM: InventoryItem = {
  id: 'item-1',
  org_id: 'org-1',
  sku: 'SKU-1',
  internal_sku: 'DL-B014-001',
  slot_position: 1,
  title: 'Charizard',
  category: 'Pokémon',
  set_name: 'Base Set',
  card_number: '4/102',
  rarity: 'Holo Rare',
  finish: 'Holo / Foil',
  condition: 'NM',
  language: 'EN',
  quantity: 2,
  cost_basis: 5,
  list_price: 14,
  market_price: 10,
  market_price_usd: 10,
  market_price_currency: 'USD',
  location_id: null,
  image_url: null,
  scan_session_id: null,
  created_at: '2026-12-29T10:00:00Z',
  updated_at: '2026-12-29T10:00:00Z',
  deleted_at: null,
} as unknown as InventoryItem;

function hasClass(el: Element, cls: string) {
  return (el.getAttribute('class') ?? '').split(/\s+/).includes(cls);
}

describe('CreateListingWizard mobile rows', () => {
  it('renders compact mobile card rows for Step 2 and Step 3', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <CreateListingWizard
          orgId="org-1"
          inventoryItems={[ITEM]}
          existingListings={[]}
          storageLocations={[]}
          connections={CONNECTIONS}
          templates={[]}
          repricingRules={[]}
          feeConfigs={FEE_CONFIGS}
          currencyCtx={CURRENCY_CTX}
          onBackToListings={vi.fn()}
          onOpenPriceRules={vi.fn()}
          onPublish={vi.fn()}
        />,
      );
    });

    const continueToCards = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Continue to Cards'),
    );
    expect(continueToCards).toBeTruthy();
    await act(async () => {
      continueToCards!.click();
    });

    const step2MobileList = Array.from(container.querySelectorAll('div')).find(
      (el) => hasClass(el, 'md:hidden') && hasClass(el, 'divide-y'),
    );
    expect(step2MobileList).toBeTruthy();
    expect(step2MobileList!.textContent).toContain('Charizard');
    expect(step2MobileList!.textContent).toContain('Base Set · #4/102');
    expect(step2MobileList!.textContent).toContain('NM');
    expect(step2MobileList!.textContent).toContain('×2');
    expect(step2MobileList!.textContent).toContain('CA$14.00');

    const selectCard = step2MobileList!.querySelector(
      'input[aria-label="Select Charizard"]',
    ) as HTMLInputElement;
    expect(selectCard).toBeTruthy();
    await act(async () => {
      selectCard.click();
    });

    const continueToPricing = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Continue to Pricing'),
    );
    expect(continueToPricing).toBeTruthy();
    await act(async () => {
      continueToPricing!.click();
    });

    const step3MobileList = Array.from(container.querySelectorAll('div')).find(
      (el) =>
        hasClass(el, 'md:hidden') &&
        hasClass(el, 'rounded-xl') &&
        el.textContent?.includes('Est. Payout'),
    );
    expect(step3MobileList).toBeTruthy();
    expect(step3MobileList!.textContent).toContain('Charizard');
    expect(step3MobileList!.textContent).toContain('eBay');
    expect(step3MobileList!.textContent).toContain('Est. Fees');
    expect(step3MobileList!.textContent).toContain('Market');
    expect(step3MobileList!.textContent).toContain('×2');

    const mobilePrice = step3MobileList!.querySelector(
      'input[aria-label="Listing price for Charizard on eBay"]',
    ) as HTMLInputElement;
    expect(mobilePrice).toBeTruthy();
    expect(mobilePrice.getAttribute('inputmode')).toBe('decimal');
    expect(mobilePrice.className).toContain('text-base');
    const priceWrap = mobilePrice.closest('div');
    expect(priceWrap?.className).toContain('min-h-[44px]');
    expect(priceWrap?.className).toContain('w-24');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});

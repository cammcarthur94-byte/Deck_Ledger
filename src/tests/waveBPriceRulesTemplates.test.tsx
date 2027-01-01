// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {ListingTemplatesTab} from '@/src/components/views/ListingTemplatesTab';
import {PriceRulesView} from '@/src/components/views/PriceRulesView';
import {createDemoWorkspace} from '@/src/lib/demoData';
import type {TenantWorkspace} from '@/src/types/domain';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

function mount(ui: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(ui);
  });
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  document.body.innerHTML = '';
});

function makeImpactWorkspace(): TenantWorkspace {
  const demo = createDemoWorkspace();
  const now = '2026-12-29T00:00:00.000Z';
  const baseItem = demo.inventoryItems[0];
  const baseListing = demo.marketplaceListings[0];
  const ebayRule = {
    id: 'r-ebay',
    org_id: demo.organization.id,
    name: 'eBay Markup 15%',
    platform: 'ebay' as const,
    platforms: ['ebay' as const],
    category: null,
    condition_filter: null,
    language_filter: null,
    min_market_price: null,
    max_market_price: null,
    skip_non_english: false,
    set_filter: null,
    strategy: 'pct_above' as const,
    adjustment_value: 15,
    min_margin_percent: 10,
    floor_price: 1.99,
    ceiling_price: null,
    fee_percent_override: null,
    fixed_fee_override: null,
    rounding_mode: 'charm' as const,
    priority: 10,
    auto_apply: false,
    is_active: true,
    created_at: now,
    updated_at: now,
  };
  return {
    ...demo,
    inventoryItems: [
      {
        ...baseItem,
        id: 'inv-1',
        title: 'Affected Card',
        manual_price_override: false,
        language: 'EN',
        market_price: 100,
        market_price_usd: 100,
        list_price: 80,
      },
      {
        ...baseItem,
        id: 'inv-2',
        title: 'Locked Card',
        manual_price_override: true,
        language: 'EN',
        market_price: 100,
        market_price_usd: 100,
        list_price: 80,
      },
    ],
    marketplaceListings: [
      {
        ...baseListing,
        id: 'lst-affected',
        inventory_item_id: 'inv-1',
        platform: 'ebay',
        status: 'active',
        currency: 'USD',
        listed_price: 80,
        manual_price_override: false,
      },
      {
        ...baseListing,
        id: 'lst-locked',
        inventory_item_id: 'inv-2',
        platform: 'ebay',
        status: 'active',
        currency: 'USD',
        listed_price: 80,
        manual_price_override: false,
      },
    ],
    repricingRules: [ebayRule],
    priceRules: [],
    repricingProposals: [],
  } as unknown as TenantWorkspace;
}

describe('Wave B PriceRulesView previews', () => {
  it('renders compact mobile channel rows below md and keeps the 5-column table for desktop', async () => {
    mount(
      <ToastProvider>
        <PriceRulesView
          workspace={makeImpactWorkspace()}
          categories={['Pokémon']}
          onUpdateFeeConfig={vi.fn()}
          onSaveRepricingRule={vi.fn()}
          onDeleteRepricingRule={vi.fn()}
          onRunRepricing={vi.fn()}
          onApproveProposal={vi.fn()}
          onRejectProposal={vi.fn()}
          onClearManualOverride={vi.fn()}
          onSavePriceRule={vi.fn()}
          onDeletePriceRule={vi.fn()}
          onEvaluatePriceRules={vi.fn(async () => ({
            queuedCount: 0,
            autoAppliedCount: 0,
            candidates: [],
          }))}
          onOpenMarketplaces={vi.fn()}
        />
      </ToastProvider>,
    );

    const previewBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.trim() === 'Preview',
    ) as HTMLButtonElement | undefined;
    expect(previewBtn).toBeTruthy();
    await act(async () => {
      previewBtn?.click();
    });

    const mobile = container?.querySelector('[data-testid="channel-preview-mobile"]');
    expect(mobile).toBeTruthy();
    expect(mobile?.className).toContain('md:hidden');
    expect(mobile?.textContent).toContain('eBay');
    expect(mobile?.textContent).toContain('Winning rule:');
    expect(mobile?.textContent).toContain('Payout');

    const desktopTable = container?.querySelector(
      '.hidden.md\\:block table',
    ) as HTMLTableElement | null;
    expect(desktopTable).toBeTruthy();
    expect(desktopTable?.querySelectorAll('thead th')).toHaveLength(5);
  });

  it('renders new bracket-edge preview cards when the Floor Price threshold is edited', async () => {
    mount(
      <ToastProvider>
        <PriceRulesView
          workspace={makeImpactWorkspace()}
          categories={['Pokémon']}
          onUpdateFeeConfig={vi.fn()}
          onSaveRepricingRule={vi.fn()}
          onDeleteRepricingRule={vi.fn()}
          onRunRepricing={vi.fn()}
          onApproveProposal={vi.fn()}
          onRejectProposal={vi.fn()}
          onClearManualOverride={vi.fn()}
          onSavePriceRule={vi.fn()}
          onDeletePriceRule={vi.fn()}
          onEvaluatePriceRules={vi.fn(async () => ({
            queuedCount: 0,
            autoAppliedCount: 0,
            candidates: [],
          }))}
          onOpenMarketplaces={vi.fn()}
        />
      </ToastProvider>,
    );

    const newRuleBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.trim() === 'New Rule',
    ) as HTMLButtonElement | undefined;
    expect(newRuleBtn).toBeTruthy();
    await act(async () => {
      newRuleBtn?.click();
    });

    const floorLabel = Array.from(document.body.querySelectorAll('label')).find((label) =>
      label.textContent?.includes('Floor Price'),
    );
    const floorInput = (floorLabel?.nextElementSibling ??
      floorLabel?.parentElement?.querySelector('input')) as HTMLInputElement | null;
    expect(floorInput).toBeTruthy();
    expect(document.body.textContent).toContain('Below Min floor');

    const setNativeValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      setNativeValue?.call(floorInput, '5');
      floorInput?.dispatchEvent(new Event('input', {bubbles: true}));
    });

    expect(document.body.textContent).toContain('4.99');
  });

  it('opens an impact drill-down with winning rule names and skip reasons', async () => {
    mount(
      <ToastProvider>
        <PriceRulesView
          workspace={makeImpactWorkspace()}
          categories={['Pokémon']}
          onUpdateFeeConfig={vi.fn()}
          onSaveRepricingRule={vi.fn()}
          onDeleteRepricingRule={vi.fn()}
          onRunRepricing={vi.fn()}
          onApproveProposal={vi.fn()}
          onRejectProposal={vi.fn()}
          onClearManualOverride={vi.fn()}
          onSavePriceRule={vi.fn()}
          onDeletePriceRule={vi.fn()}
          onEvaluatePriceRules={vi.fn(async () => ({
            queuedCount: 0,
            autoAppliedCount: 0,
            candidates: [],
          }))}
          onOpenMarketplaces={vi.fn()}
        />
      </ToastProvider>,
    );

    const previewBtn = Array.from(container?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.trim() === 'Preview',
    ) as HTMLButtonElement | undefined;
    await act(async () => {
      previewBtn?.click();
    });

    const drillButton = Array.from(container?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.includes('Show impact drill-down'),
    ) as HTMLButtonElement | undefined;
    expect(drillButton).toBeTruthy();
    expect(drillButton?.textContent).toContain('(2 cards)');
    expect(drillButton?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      drillButton?.click();
    });

    expect(drillButton?.getAttribute('aria-expanded')).toBe('true');
    expect(container?.textContent).toContain('Affected Card');
    expect(container?.textContent).toContain('Locked Card');
    expect(container?.textContent).toContain('Winning rule: eBay Markup 15%');
    expect(container?.textContent).toContain('Affected: Would update listing price');
    expect(container?.textContent).toContain('Skipped: Price Locked (manual override)');
  });
});

describe('Wave B ListingTemplatesTab picker', () => {
  const demo = createDemoWorkspace();

  function renderTemplates() {
    mount(
      <ListingTemplatesTab
        orgId={demo.organization.id}
        templates={demo.listingTemplates}
        inventoryItems={demo.inventoryItems}
        feeConfigs={demo.platformFeeConfigs}
        onSaveTemplate={vi.fn(async () => {})}
        onDeleteTemplate={vi.fn(async () => {})}
        onSetDefaultTemplate={vi.fn(async () => {})}
      />,
    );
    const button = Array.from(container?.querySelectorAll('button') ?? []).find(
      (item) => item.textContent?.trim() === 'New Template',
    ) as HTMLButtonElement | undefined;
    expect(button).toBeTruthy();
    return button!;
  }

  it('closes the picker on Escape and returns focus to the trigger', async () => {
    const trigger = renderTemplates();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      trigger.click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = container?.querySelector('#listing-template-picker');
    expect(menu).toBeTruthy();
    expect(menu?.className).toContain('rounded-2xl');
    expect(menu?.getAttribute('role')).toBe('menu');

    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}),
      );
    });
    expect(container?.querySelector('#listing-template-picker')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    expect(document.activeElement).toBe(trigger);
  });

  it('closes the picker on outside click', () => {
    const trigger = renderTemplates();
    act(() => {
      trigger.click();
    });
    expect(container?.querySelector('#listing-template-picker')).toBeTruthy();
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
    });
    expect(container?.querySelector('#listing-template-picker')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});

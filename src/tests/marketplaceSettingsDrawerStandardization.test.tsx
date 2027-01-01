// @vitest-environment jsdom
(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
import {act} from 'react';
import type {ComponentProps} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {MarketplaceSettingsDrawer} from '@/src/components/marketplaces/MarketplaceSettingsDrawer';
type MarketplacePlatform = NonNullable<Props['connection']>['platform'];

const now = '2026-12-31T12:00:00.000Z';
type Props = ComponentProps<typeof MarketplaceSettingsDrawer>;
const TAB_IDS = ['connection', 'listing', 'pricing', 'templates'] as const;
type SettingsTabId = (typeof TAB_IDS)[number];

function makeProps(platform: MarketplacePlatform): Props {
  return {
    open: true,
    orgId: 'org-1',
    connection: {
      id: `conn-${platform}`,
      org_id: 'org-1',
      platform,
      account_label: `${platform}.example`,
      external_store_id: `${platform}.example`,
      status: 'connected',
      mode: 'simulated',
      token_expires_at: null,
      last_synced_at: null,
      created_at: now,
      updated_at: now,
    },
    templates: [],
    inventoryItems: [],
    listings: [],
    repricingRules: [],
    onClose: vi.fn(),
    onSave: vi.fn(async () => {}),
    onSaveTemplate: vi.fn(async () => {}),
    onDeleteTemplate: vi.fn(async () => {}),
    onSetDefaultTemplate: vi.fn(async () => {}),
  };
}

const mounted: Array<{root: ReturnType<typeof createRoot>; container: HTMLElement}> = [];

function render(platform: MarketplacePlatform): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<MarketplaceSettingsDrawer {...makeProps(platform)} />);
  });
  mounted.push({root, container});
  return document.body.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
}

function getTab(dialog: HTMLElement, id: SettingsTabId): HTMLButtonElement {
  const button = dialog.querySelector<HTMLButtonElement>(`#marketplace-settings-tab-${id}`);
  expect(button, `tab "${id}" should exist`).toBeTruthy();
  return button!;
}

function openSettingsTab(dialog: HTMLElement, id: SettingsTabId) {
  act(() => {
    getTab(dialog, id).click();
  });
}

function expectSelectedTab(dialog: HTMLElement, activeId: SettingsTabId) {
  for (const id of TAB_IDS) {
    expect(getTab(dialog, id).getAttribute('aria-selected')).toBe(id === activeId ? 'true' : 'false');
  }
}

function sectionByTitle(dialog: HTMLElement, title: string): HTMLElement | null {
  const heading = Array.from(dialog.querySelectorAll('h3')).find(
    (node) => node.textContent?.trim() === title && node.closest('section'),
  );
  return heading?.closest('section') ?? null;
}

function ensureSection(dialog: HTMLElement, title: string): HTMLElement {
  const section = sectionByTitle(dialog, title);
  expect(section, `section "${title}" should exist`).toBeTruthy();
  return section!;
}

function sectionControls(section: HTMLElement): HTMLElement[] {
  return Array.from(
    section.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href]'),
  );
}

function visibleSectionTitles(dialog: HTMLElement): string[] {
  return Array.from(dialog.querySelectorAll('h3'))
    .filter((node) => node.closest('section') && node.closest('[hidden]') === null)
    .map((node) => node.textContent?.trim() ?? '');
}

function expectSectionReachability(dialog: HTMLElement, expectedVisibleTitles: string[]) {
  expect(visibleSectionTitles(dialog)).toEqual(expectedVisibleTitles);
  const sections = Array.from(dialog.querySelectorAll<HTMLElement>('section'));
  expect(sections.length).toBeGreaterThan(0);
  for (const section of sections) {
    const isHidden = section.closest('[hidden]') !== null;
    for (const control of sectionControls(section)) {
      if (isHidden) {
        expect(control.closest('[hidden]')).not.toBeNull();
      } else {
        expect(control.closest('[hidden]')).toBeNull();
      }
    }
  }
}

function expectControlHidden(control: HTMLElement | null | undefined) {
  expect(control).toBeTruthy();
  expect(control!.closest('[hidden]')).not.toBeNull();
}

function expectControlReachable(control: HTMLElement | null | undefined) {
  expect(control).toBeTruthy();
  expect(control!.closest('[hidden]')).toBeNull();
}

function findLabel(dialog: HTMLElement, text: string): HTMLElement | undefined {
  return Array.from(dialog.querySelectorAll<HTMLElement>('p')).find(
    (node) => node.textContent?.trim() === text,
  );
}

function findFieldByLabel(
  dialog: HTMLElement,
  labelText: string,
): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null {
  const label = Array.from(dialog.querySelectorAll('label')).find((node) =>
    node.textContent?.includes(labelText),
  );
  return label?.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    'input, select, textarea',
  ) ?? null;
}

afterEach(() => {
  for (const {root, container} of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

describe('MarketplaceSettingsDrawer standardized sections', () => {
  it('renders the eBay card anatomy, subtitles, 2-column grids, and toggle rows only on their tabs', () => {
    const dialog = render('ebay');
    expect(dialog.textContent).toContain('eBay Settings');
    expect(dialog.textContent).toContain('Disconnected');
    expect(dialog.querySelectorAll('[role="tab"]')).toHaveLength(4);
    expectSelectedTab(dialog, 'connection');
    expectSectionReachability(dialog, ['Connection', 'Business Policies']);
    expect(ensureSection(dialog, 'Business Policies').textContent).toContain(
      'Fulfillment, payment, and return policies applied to new eBay listings.',
    );

    expectControlHidden(findLabel(dialog, 'Enable Best Offer on listings')?.closest('.rounded-xl'));
    expect(sectionByTitle(dialog, 'Listing Defaults')?.closest('[hidden]')).not.toBeNull();
    expect(sectionByTitle(dialog, 'Inventory & Fulfillment')?.closest('[hidden]')).not.toBeNull();
    expect(sectionByTitle(dialog, 'Sync Rules')?.closest('[hidden]')).not.toBeNull();
    expect(sectionByTitle(dialog, 'eBay Repricing Rules')?.closest('[hidden]')).not.toBeNull();

    openSettingsTab(dialog, 'listing');
    expectSelectedTab(dialog, 'listing');
    expectSectionReachability(dialog, [
      'Listing Defaults',
      'Inventory & Fulfillment',
      'Sync Rules',
      'Listing Limits',
    ]);
    expect(ensureSection(dialog, 'Listing Defaults').textContent).toContain(
      'Marketplace region, category, and condition mapping for new listings.',
    );
    expect(ensureSection(dialog, 'Inventory & Fulfillment').textContent).toContain(
      'Warehouse location, dispatch window, and Best Offer automation.',
    );
    expect(ensureSection(dialog, 'Sync Rules').textContent).toContain(
      'Control automatic delisting and fee-adjusted pricing for eBay.',
    );
    expect(dialog.querySelectorAll('.sm\\:grid-cols-2').length).toBeGreaterThan(0);
    const toggleRow = findLabel(dialog, 'Enable Best Offer on listings')?.closest('.rounded-xl');
    expectControlReachable(toggleRow as HTMLElement | null);
    expect(toggleRow?.className).toContain('border-slate-200/80');
    expect(toggleRow?.className).toContain('px-3.5');
    expect(toggleRow?.className).toContain('py-2.5');
    expect(sectionByTitle(dialog, 'Business Policies')?.closest('[hidden]')).not.toBeNull();

    openSettingsTab(dialog, 'pricing');
    expectSelectedTab(dialog, 'pricing');
    expectSectionReachability(dialog, ['eBay Repricing Rules']);
    expect(sectionByTitle(dialog, 'Listing Defaults')?.closest('[hidden]')).not.toBeNull();
  });

  it('renders Shopify subtitles, 2-column grids, and auto-tag toggles only when their tab is active', () => {
    const dialog = render('shopify');
    expect(dialog.textContent).toContain('Shopify Settings');
    expectSelectedTab(dialog, 'connection');
    expectSectionReachability(dialog, ['Connection', 'Shopify Native Category & Filters']);
    expectControlHidden(
      findLabel(dialog, 'Auto-tag Game')?.closest('.rounded-xl'),
    );
    expect(sectionByTitle(dialog, 'Store & Location')?.closest('[hidden]')).not.toBeNull();
    expect(sectionByTitle(dialog, 'Product Defaults')?.closest('[hidden]')).not.toBeNull();
    expect(sectionByTitle(dialog, 'Pricing & Tax')?.closest('[hidden]')).not.toBeNull();

    openSettingsTab(dialog, 'listing');
    expectSelectedTab(dialog, 'listing');
    expectSectionReachability(dialog, ['Store & Location', 'Product Defaults', 'Listing Limits']);
    expect(ensureSection(dialog, 'Store & Location').textContent).toContain(
      'Default inventory location, sales channels, and collection routing.',
    );
    expect(ensureSection(dialog, 'Product Defaults').textContent).toContain(
      'Default product type, vendor, publish status, and automatic card tags.',
    );
    expect(dialog.querySelectorAll('.sm\\:grid-cols-2').length).toBeGreaterThan(0);
    const autoTagGrid = Array.from(dialog.querySelectorAll('.sm\\:grid-cols-2')).find((grid) =>
      grid.textContent?.includes('Auto-tag Game'),
    );
    expect(autoTagGrid?.textContent).toContain('Auto-tag Finish (Foil / Holo)');
    const toggles = Array.from(dialog.querySelectorAll('p')).filter((p) =>
      ['Auto-tag Game', 'Auto-tag Set Name', 'Auto-tag Finish (Foil / Holo)'].includes(
        p.textContent ?? '',
      ),
    );
    expect(toggles).toHaveLength(3);
    for (const toggle of toggles) {
      const row = toggle.closest('.rounded-xl');
      expectControlReachable(row as HTMLElement | null);
      expect(row?.className).toContain('bg-slate-50/50');
      expect(row?.className).toContain('px-3.5');
      expect(row?.className).toContain('py-2.5');
    }
    expect(sectionByTitle(dialog, 'Shopify Native Category & Filters')?.closest('[hidden]')).not.toBeNull();

    openSettingsTab(dialog, 'pricing');
    expectSelectedTab(dialog, 'pricing');
    expectSectionReachability(dialog, ['Pricing & Tax', 'Shopify Repricing Rules']);
    expect(ensureSection(dialog, 'Pricing & Tax').textContent).toContain(
      'Compare-at pricing, tax, and product tagging rules for new Shopify listings.',
    );
    expectControlHidden(
      findLabel(dialog, 'Auto-tag Game')?.closest('.rounded-xl'),
    );
    expect(dialog.textContent).toContain('Changes apply to new Shopify listings and sync jobs.');
    expectControlReachable(
      Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent?.trim() === 'Save Settings',
      ) ?? null,
    );

    openSettingsTab(dialog, 'templates');
    expectSelectedTab(dialog, 'templates');
    expect(visibleSectionTitles(dialog)).toEqual([]);
    expect(dialog.textContent).toContain('Shopify Selling Templates');
    expect(dialog.textContent).not.toContain('Save Settings');
    expect(sectionByTitle(dialog, 'Pricing & Tax')).toBeNull();
  });

  it('renders Wix subtitles, 2-column grids, and storefront defaults only on the Listing tab', () => {
    const dialog = render('wix');
    expect(dialog.textContent).toContain('Wix Store Settings');
    expectSectionReachability(dialog, ['Connection', 'Shipping & Fulfillment']);
    expect(sectionByTitle(dialog, 'Storefront & Inventory')?.closest('[hidden]')).not.toBeNull();
    expectControlHidden(findFieldByLabel(dialog, 'Default Store Collection'));

    openSettingsTab(dialog, 'listing');
    expectSectionReachability(dialog, ['Storefront & Inventory', 'Listing Limits']);
    expect(ensureSection(dialog, 'Storefront & Inventory').textContent).toContain(
      'Default store collection, stock tracking, and storefront visibility.',
    );
    expectControlReachable(findFieldByLabel(dialog, 'Default Store Collection'));
    expectControlReachable(findLabel(dialog, 'Track stock quantity in Wix Stores')?.closest('.rounded-xl') as HTMLElement | null);
    const subtitles = Array.from(dialog.querySelectorAll('p')).filter(
      (p) =>
        p.closest('[hidden]') === null &&
        p.className.includes('text-slate-500') &&
        p.className.includes('mt-0.5'),
    );
    expect(subtitles.length).toBeGreaterThanOrEqual(2);
    expect(dialog.querySelectorAll('.sm\\:grid-cols-2').length).toBeGreaterThan(0);
    expect(ensureSection(dialog, 'Storefront & Inventory').textContent).toContain(
      'Default Store Collection',
    );
    expect(ensureSection(dialog, 'Storefront & Inventory').textContent).toContain(
      'Storefront Visibility',
    );
    expect(dialog.textContent).toContain('Changes apply to new Wix listings and sync jobs.');
    expect(sectionByTitle(dialog, 'Shipping & Fulfillment')?.closest('[hidden]')).not.toBeNull();

    openSettingsTab(dialog, 'pricing');
    expectSectionReachability(dialog, ['Wix Repricing Rules']);
    expect(sectionByTitle(dialog, 'Storefront & Inventory')?.closest('[hidden]')).not.toBeNull();
  });

  it('uses the 4 shared tabs, channel switcher, and Pricing & Fees tools', () => {
    const props = makeProps('shopify');
    const squareConnection = {
      ...props.connection!,
      id: 'conn-square',
      platform: 'square' as const,
      account_label: 'Main Square Register',
    };
    const onSwitchConnection = vi.fn();
    const feeConfig = {
      id: 'fee-shopify',
      org_id: 'org-1',
      platform: 'shopify' as const,
      currency: 'USD' as const,
      percent_fee: 2.9,
      fixed_fee: 0.3,
      created_at: now,
      updated_at: now,
    };
    const makeRule = (id: string, name: string, priority: number) => ({
      id,
      org_id: 'org-1',
      name,
      platform: 'shopify' as const,
      platforms: ['shopify' as const],
      category: null,
      condition_filter: null,
      language_filter: 'ALL',
      min_market_price: null,
      max_market_price: null,
      skip_non_english: true,
      strategy: 'pct_above' as const,
      adjustment_value: 10,
      min_margin_percent: 15,
      floor_price: 0.99,
      ceiling_price: null,
      rounding_mode: 'charm' as const,
      priority,
      auto_apply: false,
      is_active: true,
      created_at: now,
      updated_at: now,
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <MarketplaceSettingsDrawer
            {...props}
            connections={[props.connection!, squareConnection]}
            onSwitchConnection={onSwitchConnection}
            feeConfig={feeConfig}
            onUpdateFeeConfig={vi.fn(async () => {})}
            onSaveRepricingRule={vi.fn(async () => {})}
            repricingRules={[
              makeRule('rule-b', 'Second Rule', 20),
              makeRule('rule-a', 'First Rule', 10),
            ]}
          />,
        );
      });
      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
      expect(dialog.textContent).not.toContain('General Settings');
      const tabs = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      expect(tabs.map((tab) => tab.id)).toEqual([
        'marketplace-settings-tab-connection',
        'marketplace-settings-tab-listing',
        'marketplace-settings-tab-pricing',
        'marketplace-settings-tab-templates',
      ]);
      expect(dialog.textContent).toContain('Connection & Policies');
      expect(dialog.textContent).toContain('Listing & Sync');
      expect(dialog.textContent).toContain('Pricing & Fees');
      expect(dialog.textContent).toContain('Templates');
      expectSelectedTab(dialog, 'connection');
      expectSectionReachability(dialog, ['Connection', 'Shopify Native Category & Filters']);

      const pricingSection = ensureSection(dialog, 'Channel Fee & Currency');
      expect(pricingSection.closest('[hidden]')).not.toBeNull();
      expectControlHidden(pricingSection.querySelector<HTMLSelectElement>('select'));
      const repricingSection = ensureSection(dialog, 'Shopify Repricing Rules');
      expect(repricingSection.closest('[hidden]')).not.toBeNull();
      const editButton = Array.from(repricingSection.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent?.trim() === 'Edit',
      );
      expectControlHidden(editButton);
      const addRuleButton = repricingSection.querySelector<HTMLButtonElement>(
        'button[aria-expanded]',
      )!;
      expectControlHidden(addRuleButton);
      expect(addRuleButton.getAttribute('aria-expanded')).toBe('false');

      const switcher = dialog.querySelector<HTMLSelectElement>('select[aria-label="Switch channel"]');
      expect(switcher).toBeTruthy();
      act(() => {
        if (switcher) {
          switcher.value = 'conn-square';
          switcher.dispatchEvent(new Event('change', {bubbles: true}));
        }
      });
      expect(onSwitchConnection).toHaveBeenCalledWith(squareConnection);

      openSettingsTab(dialog, 'pricing');
      expectSelectedTab(dialog, 'pricing');
      expectSectionReachability(dialog, [
        'Pricing & Tax',
        'Channel Fee & Currency',
        'Shopify Repricing Rules',
      ]);
      const activePricingSection = ensureSection(dialog, 'Channel Fee & Currency');
      expect(activePricingSection.textContent).toContain('Live payout preview');
      expect(activePricingSection.textContent).toContain('Net payout');
      const activeRepricingSection = ensureSection(dialog, 'Shopify Repricing Rules');
      expect(activeRepricingSection.textContent).toContain('First Rule');
      expect(activeRepricingSection.textContent).toContain('Second Rule');
      expect(activeRepricingSection.textContent.indexOf('First Rule')).toBeLessThan(
        activeRepricingSection.textContent.indexOf('Second Rule'),
      );
      expect(activeRepricingSection.textContent).toContain('List price = market price + 10%');
      expect(activeRepricingSection.textContent).toContain('never below $0.99');
      expect(activeRepricingSection.textContent).toContain('keep at least 15% margin');
      const activeEditButtons = Array.from(
        activeRepricingSection.querySelectorAll<HTMLButtonElement>('button'),
      ).filter((button) => button.textContent?.trim() === 'Edit');
      expect(activeEditButtons.length).toBeGreaterThan(0);
      for (const button of activeEditButtons) {
        expectControlReachable(button);
      }
      const activeAddRuleButton = activeRepricingSection.querySelector<HTMLButtonElement>(
        'button[aria-expanded]',
      )!;
      expectControlReachable(activeAddRuleButton);
      expect(activeAddRuleButton.textContent).toContain('Add Rule');
      expect(activeAddRuleButton.getAttribute('aria-expanded')).toBe('false');
      act(() => {
        activeAddRuleButton.click();
      });
      expect(activeAddRuleButton.getAttribute('aria-expanded')).toBe('true');
      const ruleFormInput = Array.from(
        activeRepricingSection.querySelectorAll<HTMLInputElement>('input'),
      ).find((input) => input.placeholder.includes('Shopify Singles'));
      expectControlReachable(ruleFormInput);

      expect(sectionByTitle(dialog, 'Store & Location')?.closest('[hidden]')).not.toBeNull();
      expectControlHidden(findFieldByLabel(dialog, 'Default Inventory Location'));

      openSettingsTab(dialog, 'listing');
      expectSelectedTab(dialog, 'listing');
      expectSectionReachability(dialog, ['Store & Location', 'Product Defaults', 'Listing Limits']);
      expectControlReachable(findFieldByLabel(dialog, 'Default Inventory Location'));
      expect(ensureSection(dialog, 'Channel Fee & Currency').closest('[hidden]')).not.toBeNull();
      expect(ensureSection(dialog, 'Shopify Repricing Rules').closest('[hidden]')).not.toBeNull();
      expectControlHidden(
        ensureSection(dialog, 'Shopify Repricing Rules').querySelector('button[aria-expanded]'),
      );

      openSettingsTab(dialog, 'templates');
      expectSelectedTab(dialog, 'templates');
      expect(visibleSectionTitles(dialog)).toEqual([]);
      expect(sectionByTitle(dialog, 'Channel Fee & Currency')).toBeNull();
      expect(dialog.textContent).not.toContain('Save Settings');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});

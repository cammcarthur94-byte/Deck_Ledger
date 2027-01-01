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

afterEach(() => {
  for (const {root, container} of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

describe('MarketplaceSettingsDrawer standardized sections', () => {
  it('renders the eBay card anatomy, subtitles, 2-column grids, and toggle rows', () => {
    const dialog = render('ebay');
    expect(dialog.textContent).toContain('eBay Settings');
    expect(dialog.textContent).toContain('Business Policies');
    expect(dialog.textContent).toContain(
      'Fulfillment, payment, and return policies applied to new eBay listings.',
    );
    expect(dialog.textContent).toContain(
      'Marketplace region, category, and condition mapping for new listings.',
    );
    expect(dialog.textContent).toContain(
      'Warehouse location, dispatch window, and Best Offer automation.',
    );
    expect(dialog.textContent).toContain(
      'Control automatic delisting and fee-adjusted pricing for eBay.',
    );
    expect(dialog.querySelectorAll('.sm\\:grid-cols-2').length).toBeGreaterThan(0);
    const toggleLabel = Array.from(dialog.querySelectorAll('p')).find(
      (p) => p.textContent === 'Enable Best Offer on listings',
    );
    expect(toggleLabel).toBeTruthy();
    const toggleRow = toggleLabel?.closest('.rounded-xl');
    expect(toggleRow?.className).toContain('border-slate-200/80');
    expect(toggleRow?.className).toContain('px-3.5');
    expect(toggleRow?.className).toContain('py-2.5');
    expect(dialog.textContent).toContain('Disconnected');
  });

  it('renders Shopify subtitles, 2-column grids, and grouped auto-tag toggles', () => {
    const dialog = render('shopify');
    expect(dialog.textContent).toContain('Shopify Settings');
    expect(dialog.textContent).toContain(
      'Default inventory location, sales channels, and collection routing.',
    );
    expect(dialog.textContent).toContain(
      'Default product type, vendor, publish status, and automatic card tags.',
    );
    expect(dialog.textContent).toContain('Auto-tag Game');
    expect(dialog.textContent).toContain('Auto-tag Set Name');
    expect(dialog.textContent).toContain('Auto-tag Finish (Foil / Holo)');
    expect(dialog.textContent).toContain(
      'Compare-at pricing, tax, and product tagging rules for new Shopify listings.',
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
      expect(row?.className).toContain('bg-slate-50/50');
      expect(row?.className).toContain('px-3.5');
      expect(row?.className).toContain('py-2.5');
    }
    expect(dialog.textContent).toContain('Changes apply to new Shopify listings and sync jobs.');
    expect(dialog.textContent).toContain('Save Settings');
  });

  it('renders Wix subtitles, 2-column grids, and storefront defaults', () => {
    const dialog = render('wix');
    expect(dialog.textContent).toContain('Wix Store Settings');
    expect(dialog.textContent).toContain(
      'Default store collection, stock tracking, and storefront visibility.',
    );
    expect(dialog.textContent).toContain(
      'Default package weight profile and order fulfillment sync behavior.',
    );
    expect(dialog.textContent).toContain('Track stock quantity in Wix Stores');
    const subtitles = Array.from(dialog.querySelectorAll('p')).filter(
      (p) => p.className.includes('text-slate-500') && p.className.includes('mt-0.5'),
    );
    expect(subtitles.length).toBeGreaterThanOrEqual(3);
    expect(dialog.querySelectorAll('.sm\\:grid-cols-2').length).toBeGreaterThan(0);
    expect(dialog.textContent).toContain('Default Store Collection');
    expect(dialog.textContent).toContain('Storefront Visibility');
    expect(dialog.textContent).toContain('Changes apply to new Wix listings and sync jobs.');
  });
});

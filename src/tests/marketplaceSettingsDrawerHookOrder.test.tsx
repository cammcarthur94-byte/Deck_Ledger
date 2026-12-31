// @vitest-environment jsdom
(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
import {act} from 'react';
import type {ComponentProps} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {MarketplaceSettingsDrawer} from '@/src/components/marketplaces/MarketplaceSettingsDrawer';

const now = '2026-12-31T12:00:00.000Z';

function makeProps(
  open: boolean,
): ComponentProps<typeof MarketplaceSettingsDrawer> {
  return {
    open,
    orgId: 'org-1',
    connection: {
      id: 'conn-shopify',
      org_id: 'org-1',
      platform: 'shopify',
      account_label: 'lighthouse-tcg.myshopify.com',
      external_store_id: 'lighthouse-tcg.myshopify.com',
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

describe('MarketplaceSettingsDrawer hook order', () => {
  it('opens from a closed state and renders the settings dialog without a hook-order error', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(<MarketplaceSettingsDrawer {...makeProps(false)} />);
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();

      act(() => {
        root.render(<MarketplaceSettingsDrawer {...makeProps(true)} />);
      });

      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
      expect(dialog).toBeTruthy();
      expect(dialog?.textContent).toContain('Shopify Settings');
    } finally {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });
});

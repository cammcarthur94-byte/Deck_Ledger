import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {TopBar} from '@/src/components/TopBar';
import type {NavViewId} from '@/src/types/domain';

function renderTopBar(activeView: NavViewId) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <TopBar
        activeView={activeView}
        runtimeMode="demo"
        userEmail="merchant@example.com"
        actionCount={0}
        onOpenAddInventory={vi.fn()}
        onQuickScan={vi.fn()}
        onOpenActionCenter={vi.fn()}
        onOpenAccountModal={vi.fn()}
      />,
    );
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('TopBar CTA hierarchy and mobile layout', () => {
  it('uses a secondary Add Card button on routes with their own primary CTA', () => {
    for (const view of [
      'listings',
      'orders',
      'price_rules',
      'csv_center',
      'inventory',
      'locations',
      'scanning',
      'marketplaces',
      'settings',
    ] as NavViewId[]) {
      const {container, unmount} = renderTopBar(view);
      const addButton = container.querySelector('button[aria-label="Add Card"]') as HTMLElement;
      expect(addButton).toBeTruthy();
      expect(addButton.className).toContain('border-slate-200');
      expect(addButton.className).toContain('bg-white');
      expect(addButton.className).not.toContain('bg-emerald-600');
      unmount();
    }
  });

  it('keeps Add Card emerald on routes without a competing primary CTA', () => {
    const {container, unmount} = renderTopBar('dashboard');
    const addButton = container.querySelector('button[aria-label="Add Card"]') as HTMLElement;
    expect(addButton.className).toContain('bg-emerald-600');
    expect(addButton.className).toContain('min-h-[44px]');
    expect(addButton.className).toContain('min-w-[44px]');
    const label = addButton.querySelector('span');
    expect(label?.className).toContain('hidden');
    expect(label?.className).toContain('sm:inline');
    unmount();
  });
});

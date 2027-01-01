// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import {InventoryViews} from '@/src/components/views/InventoryViews';
import {createDemoWorkspace} from '@/src/lib/demoData';

function mount(ui: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<ToastProvider>{ui}</ToastProvider>);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('Inventory mobile card editing', () => {
  it('opens the edit sheet from the card and keeps the selection checkbox from opening it', () => {
    const demo = createDemoWorkspace();
    const {container, unmount} = mount(
      <InventoryViews
        view="inventory"
        workspace={demo}
        categories={['Pokémon', 'Magic: The Gathering', 'One Piece', 'Disney Lorcana']}
        onOpenAddModal={vi.fn()}
        onOpenPublicBinder={vi.fn()}
        onUpdateInventoryItem={vi.fn().mockResolvedValue(undefined)}
        onDeleteInventoryItem={vi.fn().mockResolvedValue(undefined)}
        onAllocateNextSlot={vi.fn().mockResolvedValue('A-001')}
        onCreateLocation={vi.fn().mockResolvedValue(undefined)}
        onUpdateLocation={vi.fn().mockResolvedValue(undefined)}
        onDeleteLocation={vi.fn().mockResolvedValue(undefined)}
        onMergeDuplicateGroup={vi.fn().mockResolvedValue(undefined)}
        onImportCsvRows={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const card = container.querySelector('[data-testid="mobile-inventory-card"]') as HTMLElement;
    expect(card).toBeTruthy();
    const selectableRow = card.parentElement?.parentElement as HTMLElement;
    const checkbox = selectableRow.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox).toBeTruthy();

    act(() => {
      checkbox.click();
    });
    expect(document.body.textContent).not.toContain('Edit inventory card');

    const freshCard = container.querySelector('[data-testid="mobile-inventory-card"]') as HTMLElement;
    act(() => {
      freshCard.click();
    });

    expect(document.body.textContent).toContain('Edit inventory card');
    expect(document.querySelector('#mobile-inv-qty')?.getAttribute('inputmode')).toBe('numeric');
    expect(document.querySelector('#mobile-inv-price')?.getAttribute('inputmode')).toBe('decimal');
    expect(document.querySelector('button[aria-label="Decrease quantity"]')).toBeTruthy();
    expect(document.querySelector('button[aria-label="Increase quantity"]')).toBeTruthy();
    expect(document.body.textContent).toContain('Delete Card');

    const deleteButton = Array.from(document.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Delete Card'),
    )!;
    act(() => {
      deleteButton.click();
    });
    expect(document.body.textContent).toContain('Confirm Delete');
    expect(document.body.textContent).toContain('Keep Card');

    unmount();
  });
});

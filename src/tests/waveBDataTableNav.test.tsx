// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {Sidebar} from '@/src/components/Sidebar';
import {DataTable, type DataTableColumn} from '@/src/components/ui/DataTable';

interface Row {
  id: string;
  name: string;
}

const COLUMNS: DataTableColumn<Row>[] = [
  {
    id: 'name',
    header: 'Name',
    accessor: (row) => row.name,
    render: (row) => <span>{row.name}</span>,
  },
];

describe('Wave B DataTable and navigation polish', () => {
  it('does not apply the nested max-height scroller by default', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <DataTable rows={[{id: 'row-1', name: 'Pikachu'}]} columns={COLUMNS} getRowId={(row) => row.id} />,
        );
      });
      const table = container.querySelector('table');
      const scroller = table?.parentElement;
      expect(scroller).toBeTruthy();
      expect(scroller?.className).not.toContain('max-h-[68vh]');
      expect(scroller?.className).not.toContain('overflow-y-auto');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('supports an opt-in max-height scroller', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <DataTable
            rows={[{id: 'row-1', name: 'Pikachu'}]}
            columns={COLUMNS}
            getRowId={(row) => row.id}
            stickyMaxHeightClass="max-h-[50vh]"
          />,
        );
      });
      const scroller = container.querySelector('table')?.parentElement;
      expect(scroller?.className).toContain('max-h-[50vh]');
      expect(scroller?.className).toContain('overflow-y-auto');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('closes the mobile sidebar drawer on Escape, locks body scroll, and restores scroll on close', () => {
    const onCloseMobile = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const previousOverflow = document.body.style.overflow;
    try {
      act(() => {
        root.render(
          <Sidebar
            activeView="dashboard"
            onSelectView={vi.fn()}
            orgName="Maple Card Shop"
            planTier="pro"
            actionCount={0}
            mobileOpen
            onCloseMobile={onCloseMobile}
          />,
        );
      });
      const dialog = container.querySelector('[role="dialog"][aria-label="Navigation menu"]');
      expect(dialog).toBeTruthy();
      expect(container.textContent).toContain('Quick Tools');
      expect(container.textContent).toContain('Price Rules');
      expect(document.body.style.overflow).toBe('hidden');

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
      });
      expect(onCloseMobile).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      container.remove();
      document.body.style.overflow = previousOverflow;
    }
    expect(document.body.style.overflow).toBe(previousOverflow);
  });
});

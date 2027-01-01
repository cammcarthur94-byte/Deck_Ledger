import {act, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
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

function mount(ui: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function SelectionHarness({onRowClick}: {onRowClick: (row: Row) => void}) {
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const rows = [{id: 'row-1', name: 'Pikachu'}, {id: 'row-2', name: 'Charizard'}];
  return (
    <DataTable
      rows={rows}
      columns={COLUMNS}
      getRowId={(row) => row.id}
      selection={{selectedIds, onChangeSelectedIds: setSelectedIds}}
      renderBulkBar={() => (
        <div>
          {Object.values(selectedIds).filter(Boolean).length} selected
        </div>
      )}
      onRowClick={onRowClick}
    />
  );
}

describe('DataTable mobile shell', () => {
  it('toggles a mobile card checkbox without triggering row click', () => {
    const onRowClick = vi.fn();
    const {container, unmount} = mount(<SelectionHarness onRowClick={onRowClick} />);

    const checkbox = container.querySelector(
      'input[aria-label="Select row row-1"]',
    ) as HTMLInputElement;
    expect(checkbox).toBeTruthy();
    expect(checkbox.checked).toBe(false);

    act(() => {
      checkbox.click();
    });

    expect(checkbox.checked).toBe(true);
    expect(onRowClick).not.toHaveBeenCalled();
    expect(container.textContent).toContain('1 selected');
    unmount();
  });

  it('shows Select all page and Clear controls on mobile selection', () => {
    const {container, unmount} = mount(<SelectionHarness onRowClick={vi.fn()} />);
    const selectAll = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Select all page'),
    );
    expect(selectAll).toBeTruthy();

    act(() => {
      selectAll!.click();
    });
    expect(container.textContent).toContain('2 selected');
    expect(container.textContent).toContain('Clear page');

    const clear = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Clear',
    );
    expect(clear).toBeTruthy();
    act(() => {
      clear!.click();
    });
    expect(container.textContent).not.toContain('Clear page');
    expect(container.textContent).not.toContain('2 selected');
    unmount();
  });

  it('hides Prev and Next buttons when all rows fit on one page', () => {
    const rows = [{id: 'row-1', name: 'Pikachu'}, {id: 'row-2', name: 'Charizard'}];
    const {container, unmount} = mount(
      <DataTable rows={rows} columns={COLUMNS} getRowId={(row) => row.id} />,
    );
    const buttonLabels = Array.from(container.querySelectorAll('button')).map((button) =>
      button.textContent?.trim(),
    );
    expect(container.textContent).toContain('Showing 1–2 of 2');
    expect(buttonLabels).not.toContain('Prev');
    expect(buttonLabels).not.toContain('Next');
    unmount();
  });
});

import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {describe, expect, it, vi} from 'vitest';
import {useState} from 'react';
import {DataTable, type DataTableColumn, type DataTableFilterDef} from '@/src/components/ui/DataTable';
import {
  BulkEditBar,
  InlineBulkApplyFooter,
  type BulkEditApplyPayload,
} from '@/src/components/ui/BulkEditControls';

interface DemoRow {
  id: string;
  name: string;
  game: string;
  list_price: number;
}

const DEMO_ROWS: DemoRow[] = Array.from({length: 12}, (_, idx) => ({
  id: `row-${idx + 1}`,
  name: idx < 11 ? `Pikachu #${idx + 1}` : 'Charizard #12',
  game: idx < 11 ? 'Pokémon' : 'Magic: The Gathering',
  list_price: 1.0,
}));

function TestHarness({onBulkApply}: {onBulkApply: (p: BulkEditApplyPayload, rows: DemoRow[]) => void}) {
  const [selected, setSelected] = useState<Record<string, boolean>>({'row-1': true, 'row-2': true});
  const [open, setOpen] = useState(true);

  const columns: DataTableColumn<DemoRow>[] = [
    {
      id: 'select',
      header: 'Sel',
      sortable: false,
      render: (r) => (
        <input
          type="checkbox"
          checked={Boolean(selected[r.id])}
          onChange={(e) => setSelected((prev) => ({...prev, [r.id]: e.target.checked}))}
          aria-label={`Select ${r.name}`}
        />
      ),
    },
    {
      id: 'name',
      header: 'Name',
      accessor: (r) => r.name,
      render: (r) => <span>{r.name}</span>,
    },
    {
      id: 'game',
      header: 'Game',
      accessor: (r) => r.game,
      render: (r) => <span>{r.game}</span>,
    },
  ];

  const filters: DataTableFilterDef<DemoRow>[] = [
    {
      id: 'game',
      label: 'Game',
      options: [
        {value: 'Pokémon', label: 'Pokémon'},
        {value: 'Magic: The Gathering', label: 'Magic: The Gathering'},
      ],
      predicate: (r, val) => r.game === val,
    },
  ];

  return (
    <DataTable
      rows={DEMO_ROWS}
      columns={columns}
      filters={filters}
      filterLayout="sidebar"
      getRowId={(r) => r.id}
      renderBulkBar={({filteredRows, totalFilteredCount}) => (
        <BulkEditBar
          selectedCount={Object.values(selected).filter(Boolean).length}
          filteredCount={totalFilteredCount}
          locations={[]}
          currencySymbol="CA$"
          open={open}
          onToggleOpen={() => setOpen((p) => !p)}
          onApply={async (payload) => {
            onBulkApply(payload, filteredRows);
          }}
        />
      )}
    />
  );
}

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

describe('Side Filter Panel & Bulk Edit Controls', () => {
  it('1. renders left sidebar filters, collapses with active count badge, and scopes filteredRows strictly', () => {
    const spy = vi.fn();
    const {container, unmount} = mount(<TestHarness onBulkApply={spy} />);

    expect(container.querySelector('[aria-label="Table filters"]')).toBeTruthy();
    expect(container.textContent).toContain('Showing 12 of 12 cards');

    const gameSelect = container.querySelector('select[aria-label="Game"]') as HTMLSelectElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(gameSelect, 'Magic: The Gathering');
      gameSelect.dispatchEvent(new Event('change', {bubbles: true}));
    });

    expect(container.textContent).toContain('Showing 1 of 12 cards');
    expect(container.textContent).toContain('Clear all filters');
    expect(container.textContent).toContain('Apply to All (1)');

    const hideBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Hide Filters'),
    )!;
    act(() => {
      hideBtn.click();
    });
    expect(container.textContent).toContain('Filters (1)');
    unmount();
  });

  it('2. shows confirmation modal when Apply to All affects > 10 rows and applies on confirm', async () => {
    const spy = vi.fn();
    const {container, unmount} = mount(<TestHarness onBulkApply={spy} />);

    const priceInput = container.querySelector(
      'input[aria-label="Bulk edit price value"]',
    ) as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(priceInput, '4.50');
      priceInput.dispatchEvent(new Event('input', {bubbles: true}));
      priceInput.dispatchEvent(new Event('change', {bubbles: true}));
    });

    const applyAllBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Apply to All (12)'),
    )!;
    act(() => {
      applyAllBtn.click();
    });

    expect(container.textContent).toContain('Apply Listing Price to 12 cards?');
    expect(spy).not.toHaveBeenCalled();

    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Apply to 12 Cards'),
    )!;
    await act(async () => {
      confirmBtn.click();
    });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toMatchObject({
      field: 'list_price',
      value: '4.50',
      targetScope: 'all_filtered',
    });
    expect(spy.mock.calls[0][1]).toHaveLength(12);
    unmount();
  });

  it('3. InlineBulkApplyFooter triggers selected and all-filtered callbacks cleanly', () => {
    const onSelected = vi.fn();
    const onAll = vi.fn();
    const {container, unmount} = mount(
      <InlineBulkApplyFooter
        selectedCount={3}
        filteredCount={18}
        onApplySelected={onSelected}
        onApplyAllFiltered={onAll}
      />,
    );
    const selBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Apply to 3 selected'),
    )!;
    const allBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Apply to all (18)'),
    )!;
    act(() => {
      selBtn.click();
      allBtn.click();
    });
    expect(onSelected).toHaveBeenCalledTimes(1);
    expect(onAll).toHaveBeenCalledTimes(1);
    unmount();
  });
});

import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {Button} from '@/src/components/ui/Button';
import {Modal} from '@/src/components/ui/Modal';
import {DataTable, type DataTableColumn, type DataTableFilterDef} from '@/src/components/ui/DataTable';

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

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  document.body.style.overflow = '';
});

describe('Shared UI audit primitives', () => {
  it('Button locks and marks itself busy while loading', () => {
    const onClick = vi.fn();
    const {container, unmount} = mount(
      <Button loading onClick={onClick}>
        Save Changes
      </Button>,
    );
    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('data-loading')).toBe('true');
    expect(container.textContent).toContain('Save Changes');
    expect(container.querySelector('.animate-spin')).toBeTruthy();
    act(() => button.click());
    expect(onClick).not.toHaveBeenCalled();
    unmount();
  });

  it('Modal closes on backdrop click only when allowed', () => {
    const onClose = vi.fn();
    const closeOnBackdrop = mount(
      <Modal onClose={onClose} title="Backdrop test">
        Body
      </Modal>,
    );
    const overlay = document.body.querySelector('.fixed.inset-0.z-50') as HTMLElement;
    expect(overlay).toBeTruthy();
    act(() => overlay.click());
    expect(onClose).toHaveBeenCalledTimes(1);
    closeOnBackdrop.unmount();

    const blocked = vi.fn();
    const guarded = mount(
      <Modal onClose={blocked} title="Guarded" closeOnBackdrop={false}>
        Body
      </Modal>,
    );
    const guardedOverlay = document.body.querySelector('.fixed.inset-0.z-50') as HTMLElement;
    act(() => guardedOverlay.click());
    expect(blocked).not.toHaveBeenCalled();
    guarded.unmount();
  });

  it('DataTable debounces search and clears the query immediately', () => {
    vi.useFakeTimers();
    const rows = [
      {id: '1', name: 'Pikachu', game: 'Pokémon'},
      {id: '2', name: 'Charizard', game: 'Magic: The Gathering'},
    ];
    const columns: DataTableColumn<(typeof rows)[number]>[] = [
      {id: 'name', header: 'Name', accessor: (row) => row.name, render: (row) => row.name},
      {id: 'game', header: 'Game', accessor: (row) => row.game, render: (row) => row.game},
    ];
    const filters: DataTableFilterDef<(typeof rows)[number]>[] = [
      {
        id: 'game',
        label: 'Game',
        options: [
          {value: 'Pokémon', label: 'Pokémon'},
          {value: 'Magic: The Gathering', label: 'Magic: The Gathering'},
        ],
        predicate: (row, value) => row.game === value,
      },
    ];
    const {container, unmount} = mount(
      <DataTable rows={rows} columns={columns} filters={filters} getRowId={(row) => row.id} />,
    );
    const input = container.querySelector('input[aria-label="Search..."]') as HTMLInputElement;
    expect(input).toBeTruthy();

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'Char');
      input.dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(container.textContent).toContain('Showing 1–2 of 2');
    expect(container.textContent).toContain('Charizard');

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(container.textContent).toContain('Showing 1–1 of 1');
    expect(container.textContent).toContain('Search: “Char”');

    const clear = container.querySelector('button[aria-label="Clear search"]') as HTMLButtonElement;
    act(() => clear.click());
    expect(container.textContent).toContain('Showing 1–2 of 2');
    expect(input.value).toBe('');
    unmount();
  });

  it('DataTable filter chips reset filters and sort headers expose aria-sort', () => {
    const rows = [
      {id: '1', name: 'Pikachu', game: 'Pokémon'},
      {id: '2', name: 'Charizard', game: 'Magic: The Gathering'},
    ];
    const columns: DataTableColumn<(typeof rows)[number]>[] = [
      {id: 'name', header: 'Name', accessor: (row) => row.name, render: (row) => row.name},
      {id: 'game', header: 'Game', accessor: (row) => row.game, render: (row) => row.game},
    ];
    const filters: DataTableFilterDef<(typeof rows)[number]>[] = [
      {
        id: 'game',
        label: 'Game',
        options: [{value: 'Magic: The Gathering', label: 'Magic: The Gathering'}],
        predicate: (row, value) => row.game === value,
      },
    ];
    const {container, unmount} = mount(
      <DataTable rows={rows} columns={columns} filters={filters} getRowId={(row) => row.id} />,
    );
    const gameSelect = container.querySelector('select[aria-label="Game"]') as HTMLSelectElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(gameSelect, 'Magic: The Gathering');
      gameSelect.dispatchEvent(new Event('change', {bubbles: true}));
    });
    expect(container.textContent).toContain('Showing 1–1 of 1');
    expect(container.textContent).toContain('Game: Magic: The Gathering');

    const clearChip = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Game: Magic: The Gathering'),
    ) as HTMLButtonElement;
    act(() => clearChip.click());
    expect(container.textContent).toContain('Showing 1–2 of 2');

    const nameHeader = Array.from(container.querySelectorAll('th')).find((th) =>
      th.textContent?.includes('Name'),
    ) as HTMLTableCellElement;
    expect(nameHeader.getAttribute('aria-sort')).toBe('none');
    const sortButton = nameHeader.querySelector('button') as HTMLButtonElement;
    act(() => sortButton.click());
    expect(nameHeader.getAttribute('aria-sort')).toBe('ascending');
    act(() => sortButton.click());
    expect(nameHeader.getAttribute('aria-sort')).toBe('descending');
    unmount();
  });
});

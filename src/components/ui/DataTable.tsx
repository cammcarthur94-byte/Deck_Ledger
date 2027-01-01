import {
  AlignJustify,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  HelpCircle,
  LayoutGrid,
  PanelLeftClose,
  Rows3,
  Search,
  SlidersHorizontal,
  Table2,
  X,
} from 'lucide-react';
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  computeRangeSelection,
  computeSelectAllVisible,
} from '@/src/lib/tableSelection';

export type SortDirection = 'asc' | 'desc';
export type TableDensity = 'comfortable' | 'compact';
export type MobileTableMode = 'cards' | 'table';

export interface DataTableColumn<T> {
  id: string;
  header: string;
  headerTooltip?: string;
  accessor?: (row: T) => string | number | boolean | null | undefined;
  sortValue?: (row: T) => string | number | null | undefined;
  sortType?: 'text' | 'number' | 'date' | 'slot';
  sortable?: boolean;
  align?: 'left' | 'right' | 'center';
  className?: string;
  headerClassName?: string;
  defaultVisible?: boolean;
  hideable?: boolean;
  render: (row: T) => ReactNode;
}

export interface DataTableFilterOption {
  value: string;
  label: string;
}

export interface DataTableFilterDef<T> {
  id: string;
  label: string;
  allLabel?: string;
  options: DataTableFilterOption[];
  predicate: (row: T, value: string) => boolean;
  defaultValue?: string;
}

export interface DataTableProps<T> {
  rows?: T[];
  data?: T[];
  columns: DataTableColumn<T>[];
  getRowId?: (row: T) => string;
  rowKey?: (row: T) => string;
  searchPlaceholder?: string;
  searchPredicate?: (row: T, query: string) => boolean;
  searchAccessor?: (row: T) => string;
  filters?: DataTableFilterDef<T>[];
  initialFilterValues?: Record<string, string>;
  initialSort?: {columnId: string; direction: SortDirection} | null;
  defaultSort?: {columnId: string; direction: SortDirection} | null;
  defaultDensity?: TableDensity;
  defaultPageSize?: number;
  pageSizeOptions?: number[];
  emptyTitle?: string;
  emptyHint?: string;
  emptyDescription?: string;
  emptySearchTitle?: string;
  emptySearchDescription?: string;
  clearFiltersLabel?: string;
  hasExternalFilter?: boolean;
  onClearExternalFilters?: () => void;
  emptyAction?: ReactNode;
  emptyFooter?: ReactNode;
  toolbarLeft?: ReactNode;
  toolbarRight?: ReactNode;
  renderExpandedRow?: (row: T) => ReactNode;
  expandedRowIds?: Record<string, boolean>;
  stickyMaxHeightClass?: string;
  title?: string;
  subtitle?: string;
  showControlsBar?: boolean;
  hidePagination?: boolean;
  activeRowId?: string | null;
  flashedRowId?: string | null;
  onRowClick?: (row: T) => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  onVisibleRowIdsChange?: (rowIds: string[]) => void;
  /** Custom stacked mobile card renderer (< 768px). When omitted, a clean auto card layout is used. */
  renderMobileCard?: (row: T, meta: {isActive: boolean; isFlashed: boolean}) => ReactNode;
  /** Compact toolbar sizing/wrapping for narrow slide-over drawers. */
  compactToolbar?: boolean;
  /** Pin the first column sticky during horizontal table scrolling (default true). */
  stickyFirstColumn?: boolean;
  /** Optional floating sticky bottom action bar when rows are selected on touch/desktop. */
  mobileBulkBar?: ReactNode;
  /** Optional localStorage key to persist column visibility & density preferences. */
  storageKey?: string;
  /** Optional extra controls rendered at the top of the Customize columns popover. */
  columnMenuExtra?: ReactNode;
  /** Optional quick-filter chips bar rendered inside the controls area. */
  quickFilterBar?: ReactNode;
  /** Render filters in a sticky left sidebar ('sidebar') or classic top bar ('top', default). */
  filterLayout?: 'top' | 'sidebar';
  /** Allow collapsing the top filter dropdowns behind a Hide/Show Filters button (default true). */
  collapsibleTopFilters?: boolean;
  /** Default the left filter sidebar to collapsed when no saved preference exists. */
  defaultSideFiltersCollapsed?: boolean;
  /** Merge title, Filters button, count, density, Customize, and toolbarRight into one compact row. */
  compactSidebarHeader?: boolean;
  /** Optional quick-status pills rendered inside the left filter sidebar. */
  sidebarQuickFilters?: ReactNode;
  /** Count of active external filters (e.g. quickFilter) for sidebar/button badges. */
  externalActiveFilterCount?: number;
  /** Optional bulk-edit bar rendered right above the table, receiving currently filtered rows. */
  renderBulkBar?: (ctx: {filteredRows: T[]; totalFilteredCount: number}) => ReactNode;
  /** Optional Shift+Click range selection & visible-scoped Select All configuration. */
  selection?: {
    selectedIds: Record<string, boolean>;
    onChangeSelectedIds: (next: Record<string, boolean>) => void;
  };
  /** Notifies parent when row density changes between comfortable and compact. */
  onDensityChange?: (density: TableDensity) => void;
  /** Optional callback when "Reset to Default" is clicked in the Customize menu. */
  onResetColumns?: () => void;
  /** Noun used in the toolbar count ("Showing X of Y <itemLabel>", default "cards"). */
  itemLabel?: string;
  /** Optional compact Sort dropdown options rendered in the top controls bar. */
  sortOptions?: Array<{
    id: string;
    label: string;
    columnId: string;
    direction: SortDirection;
  }>;
  /** Render Comfortable / Compact density toggle as compact icon buttons. */
  compactDensityToggle?: boolean;
  /** Optional extra className per table row (e.g. exit transitions). */
  rowClassName?: (row: T) => string;
}

/**
 * Natural slot/alphanumeric comparator so storage slots sort A-002 -> A-012 -> A-100 -> B-003.
 */
export function compareNaturalSlot(a: string | null | undefined, b: string | null | undefined): number {
  const sa = (a ?? '').trim();
  const sb = (b ?? '').trim();
  if (!sa && !sb) {
    return 0;
  }
  if (!sa) {
    return 1;
  }
  if (!sb) {
    return -1;
  }
  return sa.localeCompare(sb, undefined, {numeric: true, sensitivity: 'base'});
}

function compareSortValues(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
  sortType: 'text' | 'number' | 'date' | 'slot',
): number {
  if (sortType === 'slot') {
    return compareNaturalSlot(a == null ? '' : String(a), b == null ? '' : String(b));
  }
  const aEmpty = a === null || a === undefined || a === '';
  const bEmpty = b === null || b === undefined || b === '';
  if (aEmpty && bEmpty) {
    return 0;
  }
  if (aEmpty) {
    return 1;
  }
  if (bEmpty) {
    return -1;
  }
  if (sortType === 'number') {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) {
      return na - nb;
    }
  }
  if (sortType === 'date') {
    const da = new Date(String(a)).getTime();
    const db = new Date(String(b)).getTime();
    if (Number.isFinite(da) && Number.isFinite(db)) {
      return da - db;
    }
  }
  return String(a).localeCompare(String(b), undefined, {numeric: true, sensitivity: 'base'});
}

export function DataTable<T>({
  rows: rowsProp,
  data: dataProp,
  columns,
  getRowId,
  rowKey,
  searchPlaceholder = 'Search...',
  searchPredicate,
  searchAccessor,
  filters = [],
  initialFilterValues,
  initialSort,
  defaultSort,
  defaultDensity = 'comfortable',
  defaultPageSize = 25,
  pageSizeOptions = [10, 25, 50, 100],
  emptyTitle = 'No matching items',
  emptyHint: emptyHintProp,
  emptyDescription,
  emptySearchTitle,
  emptySearchDescription,
  clearFiltersLabel = 'Clear Filters',
  hasExternalFilter = false,
  onClearExternalFilters,
  emptyAction,
  emptyFooter,
  toolbarLeft,
  toolbarRight,
  renderExpandedRow,
  expandedRowIds,
  stickyMaxHeightClass,
  title,
  subtitle,
  showControlsBar = true,
  hidePagination = false,
  activeRowId = null,
  flashedRowId = null,
  onRowClick,
  searchInputRef,
  onVisibleRowIdsChange,
  renderMobileCard,
  compactToolbar,
  stickyFirstColumn = true,
  mobileBulkBar,
  storageKey,
  columnMenuExtra,
  quickFilterBar,
  filterLayout = 'top',
  collapsibleTopFilters = true,
  defaultSideFiltersCollapsed = false,
  compactSidebarHeader = false,
  sidebarQuickFilters,
  externalActiveFilterCount = 0,
  renderBulkBar,
  selection,
  onDensityChange,
  onResetColumns,
  itemLabel = 'cards',
  sortOptions,
  compactDensityToggle = false,
  rowClassName,
}: DataTableProps<T>) {
  const rows = rowsProp ?? dataProp ?? [];
  const resolveRowId = getRowId ?? rowKey ?? ((_row: T, idx: number) => String(idx));
  const rowElMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const emptyHint =
    emptyHintProp ??
    emptyDescription ??
    'Try adjusting your search or clearing active filters.';
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filterValues, setFilterValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of filters) {
      init[f.id] = initialFilterValues?.[f.id] ?? f.defaultValue ?? 'all';
    }
    return init;
  });
  const [sortState, setSortState] = useState<{columnId: string; direction: SortDirection} | null>(
    initialSort ?? defaultSort ?? null,
  );
  const [density, setDensityState] = useState<TableDensity>(() => {
    if (storageKey && typeof window !== 'undefined' && window.localStorage) {
      try {
        const saved = window.localStorage.getItem(`${storageKey}_density`);
        if (saved === 'comfortable' || saved === 'compact') {
          return saved;
        }
      } catch {
        // Ignore storage errors
      }
    }
    return defaultDensity;
  });
  const setDensity = (next: TableDensity) => {
    setDensityState(next);
    onDensityChange?.(next);
    if (storageKey && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(`${storageKey}_density`, next);
      } catch {
        // Ignore storage errors
      }
    }
  };
  const [mobileMode, setMobileMode] = useState<MobileTableMode>('cards');
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const [page, setPage] = useState(1);
  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    if (storageKey && typeof window !== 'undefined' && window.localStorage) {
      try {
        const saved = window.localStorage.getItem(`${storageKey}_sidebar_open`);
        if (saved === 'false') return false;
        if (saved === 'true') return true;
      } catch {
        // Ignore storage errors
      }
    }
    return !defaultSideFiltersCollapsed;
  });
  const toggleSidebar = (next?: boolean) => {
    setSidebarOpen((prev) => {
      const resolved = typeof next === 'boolean' ? next : !prev;
      if (storageKey && typeof window !== 'undefined' && window.localStorage) {
        try {
          window.localStorage.setItem(`${storageKey}_sidebar_open`, String(resolved));
        } catch {
          // Ignore storage errors
        }
      }
      return resolved;
    });
  };
  const [collapsedFilterGroups, setCollapsedFilterGroups] = useState<Record<string, boolean>>({});
  const [mobileFilterDrawerOpen, setMobileFilterDrawerOpen] = useState(false);
  const [topFiltersOpen, setTopFiltersOpen] = useState<boolean>(() => {
    try {
      if (storageKey && typeof window !== 'undefined') {
        const stored = localStorage.getItem(`${storageKey}:topFiltersOpen`);
        if (stored === '0') return false;
      }
    } catch {
      // Non-fatal
    }
    return !defaultSideFiltersCollapsed;
  });

  const toggleTopFilters = () => {
    setTopFiltersOpen((prev) => {
      const next = !prev;
      try {
        if (storageKey && typeof window !== 'undefined') {
          localStorage.setItem(`${storageKey}:topFiltersOpen`, next ? '1' : '0');
        }
      } catch {
        // Non-fatal
      }
      return next;
    });
  };
  const [lastSelectedRowId, setLastSelectedRowId] = useState<string | null>(null);
  const lastShiftKeyRef = useRef(false);
  const columnMenuRef = useRef<HTMLDivElement>(null);
  const bulkBarRef = useRef<HTMLDivElement>(null);
  const [bulkBarHeight, setBulkBarHeight] = useState(0);

  useEffect(() => {
    setLastSelectedRowId(null);
  }, [sortState, filterValues, search]);

  const [visibleColumnIds, setVisibleColumnIds] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const col of columns) {
      map[col.id] = col.defaultVisible !== false;
    }
    if (storageKey && typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem(`${storageKey}_cols`);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, boolean>;
          for (const col of columns) {
            if (typeof parsed[col.id] === 'boolean') {
              map[col.id] = parsed[col.id];
            }
          }
        }
      } catch {
        // Ignore storage errors
      }
    }
    return map;
  });

  useEffect(() => {
    if (storageKey && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(`${storageKey}_cols`, JSON.stringify(visibleColumnIds));
      } catch {
        // Ignore storage errors
      }
    }
  }, [storageKey, visibleColumnIds]);

  const handleResetColumns = () => {
    const map: Record<string, boolean> = {};
    for (const col of columns) {
      map[col.id] = col.defaultVisible !== false;
    }
    setVisibleColumnIds(map);
    onResetColumns?.();
  };

  useEffect(() => {
    if (!initialFilterValues) {
      return;
    }
    setFilterValues((prev) => {
      const next = {...prev};
      for (const [k, v] of Object.entries(initialFilterValues)) {
        next[k] = v;
      }
      return next;
    });
    setPage(1);
  }, [initialFilterValues]);

  useEffect(() => {
    setVisibleColumnIds((prev) => {
      let changed = false;
      const next = {...prev};
      for (const col of columns) {
        if (!(col.id in next)) {
          next[col.id] = col.defaultVisible !== false;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [columns]);

  useEffect(() => {
    if (!columnMenuOpen) {
      return;
    }
    const handleClickOutside = (ev: MouseEvent) => {
      if (columnMenuRef.current && !columnMenuRef.current.contains(ev.target as Node)) {
        setColumnMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [columnMenuOpen]);

  useEffect(() => {
    if (searchInput === search) {
      return;
    }
    const timeout = window.setTimeout(() => {
      setSearch(searchInput);
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [searchInput, search]);

  const activeFilters = useMemo(() => {
    const active: Array<{id: string; label: string; valueLabel: string}> = [];
    for (const f of filters) {
      const val = filterValues[f.id] ?? 'all';
      if (val && val !== 'all') {
        const opt = f.options.find((o) => o.value === val);
        active.push({
          id: f.id,
          label: f.label,
          valueLabel: opt?.label ?? val,
        });
      }
    }
    return active;
  }, [filters, filterValues]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      for (const f of filters) {
        const val = filterValues[f.id] ?? 'all';
        if (val && val !== 'all' && !f.predicate(row, val)) {
          return false;
        }
      }
      if (!q) {
        return true;
      }
      if (searchPredicate) {
        return searchPredicate(row, q);
      }
      if (searchAccessor) {
        return searchAccessor(row).toLowerCase().includes(q);
      }
      return columns.some((col) => {
        if (!col.accessor) {
          return false;
        }
        const v = col.accessor(row);
        return v !== null && v !== undefined && String(v).toLowerCase().includes(q);
      });
    });
  }, [rows, filters, filterValues, search, searchPredicate, searchAccessor, columns]);

  const sortedRows = useMemo(() => {
    if (!sortState) {
      return filteredRows;
    }
    const col = columns.find((c) => c.id === sortState.columnId);
    if (!col) {
      return filteredRows;
    }
    const getter = col.sortValue ?? col.accessor;
    if (!getter) {
      return filteredRows;
    }
    const sortType = col.sortType ?? 'text';
    const dir = sortState.direction === 'asc' ? 1 : -1;
    return [...filteredRows].sort((a, b) => {
      const va = getter(a);
      const vb = getter(b);
      return (
        compareSortValues(
          typeof va === 'boolean' ? (va ? 1 : 0) : va,
          typeof vb === 'boolean' ? (vb ? 1 : 0) : vb,
          sortType,
        ) * dir
      );
    });
  }, [filteredRows, sortState, columns]);

  const orderedVisibleIds = useMemo(
    () => sortedRows.map((row, idx) => resolveRowId(row, idx)),
    [sortedRows],
  );

  const allVisibleSelected =
    Boolean(selection) &&
    orderedVisibleIds.length > 0 &&
    orderedVisibleIds.every((id) => Boolean(selection?.selectedIds[id]));
  const someVisibleSelected =
    Boolean(selection) &&
    orderedVisibleIds.some((id) => Boolean(selection?.selectedIds[id])) &&
    !allVisibleSelected;

  const totalCount = sortedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, safePage, pageSize]);

  const selectedRowCount = selection
    ? Object.values(selection.selectedIds).filter(Boolean).length
    : 0;
  const pagedRowIds = pagedRows.map((row, idx) => resolveRowId(row, idx));
  const allPagedSelected =
    pagedRowIds.length > 0 && pagedRowIds.every((id) => Boolean(selection?.selectedIds[id]));
  const inlineBulkBar = renderBulkBar?.({filteredRows: sortedRows, totalFilteredCount: totalCount});
  const hasBulkBarCandidate = Boolean(mobileBulkBar) || Boolean(inlineBulkBar);
  const hasReservedBulkBar = bulkBarHeight > 0;

  useEffect(() => {
    if (!hasBulkBarCandidate) {
      setBulkBarHeight(0);
      return;
    }
    const node = bulkBarRef.current;
    if (!node) return;
    const measure = () => {
      const next = Math.ceil(node.getBoundingClientRect().height);
      setBulkBarHeight(next > 0 ? next : 0);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasBulkBarCandidate]);

  useEffect(() => {
    if (!onVisibleRowIdsChange) {
      return;
    }
    onVisibleRowIdsChange(pagedRows.map((row, idx) => resolveRowId(row, idx)));
  }, [pagedRows, onVisibleRowIdsChange]);

  useEffect(() => {
    if (!activeRowId) {
      return;
    }
    const el = rowElMapRef.current.get(activeRowId);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({block: 'nearest', behavior: 'smooth'});
    }
  }, [activeRowId]);

  const visibleColumns = useMemo(
    () => columns.filter((col) => visibleColumnIds[col.id] !== false),
    [columns, visibleColumnIds],
  );

  const sortableColumns = useMemo(
    () => columns.filter((col) => col.sortable !== false && Boolean(col.sortValue || col.accessor)),
    [columns],
  );

  const toggleSort = (columnId: string) => {
    setSortState((prev) => {
      if (!prev || prev.columnId !== columnId) {
        return {columnId, direction: 'asc'};
      }
      if (prev.direction === 'asc') {
        return {columnId, direction: 'desc'};
      }
      return null;
    });
    setPage(1);
  };

  const clearAllFilters = () => {
    setSearchInput('');
    setSearch('');
    const cleared: Record<string, string> = {};
    for (const f of filters) {
      cleared[f.id] = 'all';
    }
    setFilterValues(cleared);
    setPage(1);
  };

  const cellPad = density === 'comfortable' ? 'px-4 py-3.5 md:py-3' : 'px-3 py-2.5 md:py-2';
  const headPad = density === 'comfortable' ? 'px-4 py-3' : 'px-3 py-2';
  const startIndex = totalCount === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(safePage * pageSize, totalCount);
  const hasActiveSearchOrFilter = search.trim().length > 0 || activeFilters.length > 0;
  const hideableColumns = columns.filter((c) => c.hideable !== false);

  const renderDefaultMobileCard = (row: T) => {
    const imageCol = visibleColumns.find(
      (c) => c.id === 'image' || c.id === 'thumbnail' || c.id === 'photo',
    );
    const selectCol = visibleColumns.find((c) => c.id === 'select');
    const actionsCol = visibleColumns.find((c) => c.id === 'actions');
    const primaryCol =
      visibleColumns.find(
        (c) =>
          c !== imageCol &&
          c !== selectCol &&
          c !== actionsCol &&
          c.id !== 'image' &&
          c.id !== 'thumbnail' &&
          c.id !== 'photo',
      ) ?? visibleColumns[0];
    const detailCols = visibleColumns.filter(
      (c) => c !== imageCol && c !== primaryCol && c !== selectCol && c !== actionsCol,
    );

    return (
      <div className="flex items-start gap-3 p-3.5">
        {imageCol && <div className="shrink-0">{imageCol.render(row)}</div>}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-start gap-2">
              {selectCol && <div className="shrink-0 pt-0.5">{selectCol.render(row)}</div>}
              <div className="min-w-0 flex-1 text-sm font-semibold text-slate-900 [&_*]:!text-left">
                {primaryCol?.render(row)}
              </div>
            </div>
            {actionsCol && <div className="shrink-0">{actionsCol.render(row)}</div>}
          </div>

          {detailCols.length > 0 && (
            <div className="space-y-1.5">
              {detailCols.map((col) => (
                <div
                  key={col.id}
                  className="flex items-start justify-between gap-3 text-xs"
                >
                  <span className="shrink-0 pt-0.5 text-[11px] font-medium text-slate-500">
                    {col.header}
                  </span>
                  <div className="min-w-0 max-w-[68%] text-right text-xs text-slate-700 [&_*]:!text-right">
                    {col.render(row)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const isSidebarLayout = filterLayout === 'sidebar';
  const totalActiveFilterCount =
    activeFilters.length + (search.trim() ? 1 : 0) + externalActiveFilterCount;

  const renderSidebarFilterControls = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-slate-500" />
          <span className="text-sm font-semibold text-slate-900">Filters</span>
          {totalActiveFilterCount > 0 && (
            <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-emerald-100 px-1.5 text-[11px] font-bold tabular-nums text-emerald-800">
              {totalActiveFilterCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {totalActiveFilterCount > 0 && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="inline-flex min-h-[44px] md:min-h-[28px] items-center text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline whitespace-nowrap"
            >
              Clear all
            </button>
          )}
          <button
            type="button"
            onClick={() => toggleSidebar(false)}
            aria-label="Collapse filters"
            title="Collapse filter panel"
            className="hidden lg:inline-flex min-h-[44px] min-w-[44px] md:min-h-[32px] md:min-w-[32px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 motion-safe:transition-colors"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
        <input
          ref={searchInputRef}
          type="text"
          aria-label={searchPlaceholder}
          value={searchInput}
          onChange={(e) => {
            setSearchInput(e.target.value);
            setPage(1);
          }}
          placeholder={searchPlaceholder}
          className="w-full min-h-[44px] md:min-h-[40px] rounded-xl border border-slate-200 bg-white pl-9 pr-8 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none transition-colors"
        />
        {searchInput && (
          <button
            type="button"
            onClick={() => {
              setSearchInput('');
              setSearch('');
              setPage(1);
            }}
            aria-label="Clear search"
            className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-md text-slate-400 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {sidebarQuickFilters && (
        <div className="space-y-1.5 border-t border-slate-100 pt-3">
          {sidebarQuickFilters}
        </div>
      )}

      <div className="space-y-2.5 border-t border-slate-100 pt-3">
        {filters.map((filter) => {
          const val = filterValues[filter.id] ?? 'all';
          const isActive = val !== 'all' && val !== '';
          const isCollapsed = Boolean(collapsedFilterGroups[filter.id]);
          return (
            <div key={filter.id} className="space-y-1">
              <button
                type="button"
                onClick={() =>
                  setCollapsedFilterGroups((prev) => ({
                    ...prev,
                    [filter.id]: !prev[filter.id],
                  }))
                }
                className="flex w-full min-h-[44px] md:min-h-[32px] items-center justify-between py-0.5 text-left"
              >
                <span className="text-xs font-semibold text-slate-700">
                  {filter.label}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  {isActive && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-emerald-100 px-1 text-[10px] font-bold tabular-nums text-emerald-800">
                      1
                    </span>
                  )}
                  <ChevronRight
                    className={`h-3.5 w-3.5 text-slate-400 motion-safe:transition-transform motion-safe:duration-150 ${
                      isCollapsed ? '' : 'rotate-90'
                    }`}
                  />
                </span>
              </button>
              {!isCollapsed && (
                <select
                  id={`sidebar-filter-${filter.id}`}
                  aria-label={filter.label}
                  value={val}
                  onChange={(e) => {
                    setFilterValues((prev) => ({...prev, [filter.id]: e.target.value}));
                    setPage(1);
                  }}
                  className="w-full min-h-[44px] md:min-h-[38px] rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                >
                  <option value="all">All {filter.allLabel ?? filter.label}</option>
                  {filter.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  const activeSortColumn = sortState
    ? columns.find((c) => c.id === sortState.columnId)
    : null;

  const tableCardContent = (
    <div
      style={
        hasReservedBulkBar
          ? ({['--bulk-bar-h' as string]: `${bulkBarHeight}px`} as CSSProperties)
          : undefined
      }
      className={`rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden [&_button:focus-visible]:outline-none [&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-emerald-500 [&_button:focus-visible]:ring-offset-1 [&_select:focus-visible]:outline-none [&_select:focus-visible]:ring-2 [&_select:focus-visible]:ring-emerald-500 [&_select:focus-visible]:ring-offset-1 [&_input:focus-visible]:outline-none [&_input:focus-visible]:ring-2 [&_input:focus-visible]:ring-emerald-500 [&_input:focus-visible]:ring-offset-1 ${
        hasReservedBulkBar
          ? 'pb-[calc(var(--bulk-bar-h)+var(--mobile-nav-h)+1rem)] md:pb-[calc(var(--bulk-bar-h)+1.5rem)]'
          : ''
      }`}
    >
      {!compactSidebarHeader && (title || subtitle || toolbarLeft || toolbarRight) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 sm:px-5 py-4">
          <div className="min-w-0">
            {title && <h2 className="text-base font-semibold text-slate-900">{title}</h2>}
            {subtitle && (
              <p className="mt-0.5 text-sm text-slate-600 leading-relaxed">{subtitle}</p>
            )}
            {toolbarLeft}
          </div>
          {toolbarRight && (
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:shrink-0">
              {toolbarRight}
            </div>
          )}
        </div>
      )}

      {showControlsBar && isSidebarLayout && (
        <div className="border-b border-slate-200 bg-slate-50/50 px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            {compactSidebarHeader && title && (
              <h2 className="text-sm font-bold text-slate-900 mr-1">{title}</h2>
            )}
            <button
              type="button"
              onClick={() => toggleSidebar()}
              className="hidden 2xl:inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40 whitespace-nowrap motion-safe:transition-colors"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
              <span>
                {sidebarOpen
                  ? 'Hide Filters'
                  : totalActiveFilterCount > 0
                    ? `Filters (${totalActiveFilterCount})`
                    : 'Show Filters'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setMobileFilterDrawerOpen(true)}
              className="2xl:hidden inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
              <span>
                {totalActiveFilterCount > 0
                  ? `Filters (${totalActiveFilterCount})`
                  : 'Filters'}
              </span>
            </button>
            <span className="text-xs font-medium text-slate-600 tabular-nums">
              Showing {totalCount} of {rows.length} {itemLabel}
              {activeSortColumn && (
                <span className="text-slate-500">
                  {' '}
                  · Sorted by {activeSortColumn.header} (
                  {sortState?.direction === 'asc' ? '↑' : '↓'})
                </span>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Density toggle */}
            <div className="hidden md:inline-flex rounded-xl bg-slate-100 p-1 text-xs">
              <button
                type="button"
                onClick={() => setDensity('comfortable')}
                className={`rounded-lg px-2.5 py-1 whitespace-nowrap motion-safe:transition-colors ${
                  density === 'comfortable'
                    ? 'bg-white text-slate-900 font-medium shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Comfortable
              </button>
              <button
                type="button"
                onClick={() => setDensity('compact')}
                className={`rounded-lg px-2.5 py-1 whitespace-nowrap motion-safe:transition-colors ${
                  density === 'compact'
                    ? 'bg-white text-slate-900 font-medium shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Compact
              </button>
            </div>

            {(hideableColumns.length > 0 || columnMenuExtra) && (
              <div ref={columnMenuRef} className="relative hidden md:block">
                <button
                  type="button"
                  onClick={() => setColumnMenuOpen((prev) => !prev)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40 whitespace-nowrap motion-safe:transition-colors"
                  aria-expanded={columnMenuOpen}
                >
                  <Columns3 className="h-3.5 w-3.5 text-slate-500" />
                  <span>Customize</span>
                </button>
                {columnMenuOpen && (
                  <div className="animate-modal-in absolute right-0 z-50 mt-1.5 w-60 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xl">
                    <div className="flex items-center justify-between px-2 py-1">
                      <span className="text-xs font-semibold text-slate-500">
                        Visible Columns
                      </span>
                      <button
                        type="button"
                        onClick={handleResetColumns}
                        className="text-[11px] font-semibold text-emerald-700 hover:underline whitespace-nowrap"
                      >
                        Reset to Default
                      </button>
                    </div>
                    {columnMenuExtra && (
                      <div className="mt-1 border-b border-slate-100 pb-2 mb-1">
                        {columnMenuExtra}
                      </div>
                    )}
                    <div className="mt-1 space-y-0.5 max-h-64 overflow-y-auto">
                      {hideableColumns.map((col) => {
                        const checked = visibleColumnIds[col.id] !== false;
                        return (
                          <label
                            key={col.id}
                            className="flex min-h-[36px] items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const nextChecked = e.target.checked;
                                const currentCount = visibleColumns.length;
                                if (!nextChecked && currentCount <= 2) {
                                  return;
                                }
                                setVisibleColumnIds((prev) => ({
                                  ...prev,
                                  [col.id]: nextChecked,
                                }));
                              }}
                              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                            />
                            <span className="whitespace-nowrap">{col.header}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
            {compactSidebarHeader && toolbarRight}
          </div>
        </div>
      )}

      {showControlsBar && !isSidebarLayout && (
        <div
          className={`border-b border-slate-200 bg-slate-50/50 px-4 sm:px-5 ${
            compactToolbar ? 'py-2.5 space-y-2' : 'py-3.5 space-y-3'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              className={`relative ${
                compactToolbar
                  ? 'basis-full sm:basis-auto flex-1 min-w-0 sm:min-w-[180px]'
                  : 'flex-1 min-w-[200px]'
              }`}
            >
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                aria-label={searchPlaceholder}
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  setPage(1);
                }}
                placeholder={searchPlaceholder}
                className={`w-full ${
                  compactToolbar
                    ? 'h-10 min-h-[40px] md:h-10 md:min-h-[40px]'
                    : 'min-h-[44px] md:min-h-[38px]'
                } rounded-lg border border-slate-200 bg-white pl-9 pr-10 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none transition-colors`}
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setSearch('');
                    setPage(1);
                  }}
                  aria-label="Clear search"
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-md text-slate-400 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {collapsibleTopFilters && (filters.length > 0 || quickFilterBar) && (
              <button
                type="button"
                onClick={toggleTopFilters}
                className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap motion-safe:transition-colors"
                aria-expanded={topFiltersOpen}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
                <span>
                  {topFiltersOpen
                    ? 'Hide Filters'
                    : totalActiveFilterCount > 0
                      ? `Filters (${totalActiveFilterCount})`
                      : 'Show Filters'}
                </span>
              </button>
            )}

            {(topFiltersOpen || !collapsibleTopFilters) &&
              filters.map((filter) => (
              <label key={filter.id} className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <span className="sr-only">{filter.label}</span>
                <select
                  aria-label={filter.label}
                  value={filterValues[filter.id] ?? 'all'}
                  onChange={(e) => {
                    setFilterValues((prev) => ({...prev, [filter.id]: e.target.value}));
                    setPage(1);
                  }}
                  className="min-h-[44px] md:min-h-[38px] max-w-[148px] truncate rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-800 focus:border-emerald-600 focus:outline-none whitespace-nowrap"
                >
                  <option value="all">All {filter.allLabel ?? filter.label}</option>
                  {filter.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}

            {/* Optional compact Sort dropdown */}
            {sortOptions && sortOptions.length > 0 && (
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <span className="sr-only">Sort by</span>
                <select
                  aria-label="Sort by"
                  value={
                    sortState
                      ? `${sortState.columnId}:${sortState.direction}`
                      : ''
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      setSortState(null);
                    } else {
                      const [columnId, direction] = val.split(':') as [
                        string,
                        SortDirection,
                      ];
                      setSortState({columnId, direction});
                    }
                    setPage(1);
                  }}
                  className="min-h-[44px] md:min-h-[38px] max-w-[168px] truncate rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-800 focus:border-emerald-600 focus:outline-none whitespace-nowrap"
                >
                  <option value="">Sort: Default</option>
                  {sortOptions.map((opt) => (
                    <option
                      key={opt.id}
                      value={`${opt.columnId}:${opt.direction}`}
                    >
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {/* Phone-only sort selector when in Cards mode */}
            {sortableColumns.length > 0 && mobileMode === 'cards' && (!sortOptions || sortOptions.length === 0) && (
              <label className="md:hidden flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <span className="sr-only">Sort cards</span>
                <select
                  aria-label="Sort by"
                  value={sortState ? `${sortState.columnId}:${sortState.direction}` : ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      setSortState(null);
                    } else {
                      const [columnId, direction] = val.split(':') as [string, SortDirection];
                      setSortState({columnId, direction});
                    }
                    setPage(1);
                  }}
                  className={`${
                    compactToolbar ? 'h-10 min-h-[40px] px-2 max-w-[128px]' : 'min-h-[44px] px-3'
                  } rounded-lg border border-slate-200 bg-white py-2 text-sm text-slate-800 focus:border-emerald-600 focus:outline-none whitespace-nowrap`}
                >
                  <option value="">Sort: Default</option>
                  {sortableColumns.map((col) => (
                    <Fragment key={col.id}>
                      <option value={`${col.id}:asc`}>{col.header} (A–Z / Low)</option>
                      <option value={`${col.id}:desc`}>{col.header} (Z–A / High)</option>
                    </Fragment>
                  ))}
                </select>
              </label>
            )}

            <div className="ml-auto flex flex-wrap items-center gap-2 shrink-0">
              {selection && (
                <div className="md:hidden flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const next = {...selection.selectedIds};
                      for (const id of pagedRowIds) {
                        if (allPagedSelected) delete next[id];
                        else next[id] = true;
                      }
                      selection.onChangeSelectedIds(next);
                    }}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {allPagedSelected ? 'Clear page' : 'Select all page'}
                  </button>
                  {selectedRowCount > 0 && (
                    <button
                      type="button"
                      onClick={() => selection.onChangeSelectedIds({})}
                      className="inline-flex min-h-[44px] items-center rounded-lg px-2 text-[11px] font-semibold text-emerald-700 hover:underline whitespace-nowrap"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}
              {/* Mobile Cards / Table switcher (< 768px) */}
              <div
                className="relative grid grid-cols-2 md:hidden rounded-xl border border-slate-200 bg-slate-100 p-0.5"
                role="group"
                aria-label="Mobile view layout"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-0.25rem)/2)] rounded-lg bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
                  style={{transform: `translateX(${mobileMode === 'cards' ? 0 : 100}%)`}}
                />
                <button
                  type="button"
                  onClick={() => setMobileMode('cards')}
                  className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                    compactToolbar ? 'h-9 min-h-[36px] px-2.5' : 'min-h-[40px] px-3'
                  } ${
                    mobileMode === 'cards'
                      ? 'text-slate-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>Cards</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileMode('table')}
                  className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                    compactToolbar ? 'h-9 min-h-[36px] px-2.5' : 'min-h-[40px] px-3'
                  } ${
                    mobileMode === 'table'
                      ? 'text-slate-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Table2 className="h-3.5 w-3.5" />
                  <span>Table</span>
                </button>
              </div>

              {/* Desktop/Tablet density switcher with sliding pill */}
              <div
                className="relative hidden md:grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-0.5"
                role="group"
                aria-label="Row density"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-0.25rem)/2)] rounded-lg bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
                  style={{transform: `translateX(${density === 'comfortable' ? 0 : 100}%)`}}
                />
                <button
                  type="button"
                  onClick={() => setDensity('comfortable')}
                  title="Comfortable row density"
                  aria-label="Comfortable density"
                  className={`relative z-10 inline-flex items-center justify-center rounded-lg ${
                    compactDensityToggle ? 'px-2 py-1.5' : 'px-3 py-1.5'
                  } text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                    density === 'comfortable'
                      ? 'text-slate-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {compactDensityToggle ? (
                    <Rows3 className="h-3.5 w-3.5" />
                  ) : (
                    'Comfortable'
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setDensity('compact')}
                  title="Compact row density"
                  aria-label="Compact density"
                  className={`relative z-10 inline-flex items-center justify-center rounded-lg ${
                    compactDensityToggle ? 'px-2 py-1.5' : 'px-3 py-1.5'
                  } text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                    density === 'compact'
                      ? 'text-slate-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {compactDensityToggle ? (
                    <AlignJustify className="h-3.5 w-3.5" />
                  ) : (
                    'Compact'
                  )}
                </button>
              </div>

              {(hideableColumns.length > 0 || columnMenuExtra) && (
                <div ref={columnMenuRef} className="relative hidden md:block">
                  <button
                    type="button"
                    onClick={() => setColumnMenuOpen((prev) => !prev)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40 whitespace-nowrap motion-safe:transition-colors"
                    aria-expanded={columnMenuOpen}
                  >
                    <Columns3 className="h-3.5 w-3.5 text-slate-500" />
                    <span>Customize</span>
                  </button>
                  {columnMenuOpen && (
                    <div className="animate-modal-in absolute right-0 z-50 mt-1.5 w-60 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xl">
                      <div className="flex items-center justify-between px-2 py-1">
                        <span className="text-xs font-semibold text-slate-500">
                          Visible Columns
                        </span>
                        <button
                          type="button"
                          onClick={handleResetColumns}
                          className="text-[11px] font-semibold text-emerald-700 hover:underline whitespace-nowrap"
                        >
                          Reset to Default
                        </button>
                      </div>
                      {columnMenuExtra && (
                        <div className="mt-1 border-b border-slate-100 pb-2 mb-1">
                          {columnMenuExtra}
                        </div>
                      )}
                      <div className="mt-1 space-y-0.5 max-h-64 overflow-y-auto">
                        {hideableColumns.map((col) => {
                          const checked = visibleColumnIds[col.id] !== false;
                          return (
                            <label
                              key={col.id}
                              className="flex min-h-[36px] items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const nextChecked = e.target.checked;
                                  const currentCount = visibleColumns.length;
                                  if (!nextChecked && currentCount <= 2) {
                                    return;
                                  }
                                  setVisibleColumnIds((prev) => ({
                                    ...prev,
                                    [col.id]: nextChecked,
                                  }));
                                }}
                                className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                              />
                              <span className="whitespace-nowrap">{col.header}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {quickFilterBar && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">{quickFilterBar}</div>
          )}

          {hasActiveSearchOrFilter && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-slate-500">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Active filters:
              </span>
              {search.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setSearch('');
                    setPage(1);
                  }}
                  className="inline-flex min-h-[44px] md:min-h-[28px] items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap transition-colors"
                >
                  <span>Search: &ldquo;{search.trim()}&rdquo;</span>
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
              {activeFilters.map((af) => (
                <button
                  key={af.id}
                  type="button"
                  onClick={() => {
                    setFilterValues((prev) => ({...prev, [af.id]: 'all'}));
                    setPage(1);
                  }}
                  className="inline-flex min-h-[44px] md:min-h-[28px] items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap transition-colors"
                >
                  <span>
                    {af.label}: {af.valueLabel}
                  </span>
                  <X className="h-3.5 w-3.5" />
                </button>
              ))}
              <button
                type="button"
                onClick={clearAllFilters}
                className="ml-1 inline-flex min-h-[44px] md:min-h-[28px] items-center px-1 text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap"
              >
                Clear Filters
              </button>
            </div>
          )}
        </div>
      )}

      {pagedRows.length === 0 ? (
        <div className="px-6 py-12 text-center space-y-2">
          <div className="text-sm font-semibold text-slate-900">
            {hasActiveSearchOrFilter || hasExternalFilter
              ? (emptySearchTitle ?? emptyTitle)
              : emptyTitle}
          </div>
          <p className="text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
            {hasActiveSearchOrFilter || hasExternalFilter
              ? (emptySearchDescription ?? emptyHint)
              : emptyHint}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            {(hasActiveSearchOrFilter || hasExternalFilter) && (
              <button
                type="button"
                onClick={() => {
                  clearAllFilters();
                  onClearExternalFilters?.();
                }}
                className="min-h-[44px] md:min-h-[38px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                {clearFiltersLabel}
              </button>
            )}
            {emptyAction}
          </div>
          {emptyFooter && <div className="mt-3 text-center">{emptyFooter}</div>}
        </div>
      ) : (
        <>
          {/* Mobile Stacked Card List (< 768px when mobileMode === 'cards') */}
          <div
            className={`${
              mobileMode === 'cards' ? 'block md:hidden' : 'hidden'
            } divide-y divide-slate-200`}
          >
            {pagedRows.map((row, rowIdx) => {
              const rowId = resolveRowId(row, rowIdx);
              const isExpanded = Boolean(renderExpandedRow && expandedRowIds?.[rowId]);
              const isActive = activeRowId === rowId;
              const isFlashed = flashedRowId === rowId;

              return (
                <div
                  key={rowId}
                  ref={(node) => {
                    if (node && mobileMode === 'cards') {
                      rowElMapRef.current.set(rowId, node);
                    }
                  }}
                  data-active-row={isActive ? 'true' : undefined}
                  onClick={() => onRowClick?.(row)}
                  className={`p-0 transition-colors duration-150 ${
                    isActive
                      ? 'ring-2 ring-inset ring-emerald-500/40 bg-emerald-50/40'
                      : 'bg-white'
                  } ${isFlashed ? 'animate-row-flash' : ''} ${
                    onRowClick ? 'cursor-pointer' : ''
                  }`}
                >
                  <div className={selection ? 'flex items-start' : undefined}>
                    {selection && (
                      <label
                        className="flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-start justify-center pt-3.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(selection.selectedIds[rowId])}
                          aria-label={`Select row ${rowId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            lastShiftKeyRef.current = e.shiftKey;
                          }}
                          onChange={(e) => {
                            const shiftKey =
                              lastShiftKeyRef.current ||
                              Boolean((e.nativeEvent as MouseEvent | undefined)?.shiftKey);
                            lastShiftKeyRef.current = false;
                            const {nextSelectedIds, nextAnchorId} = computeRangeSelection({
                              orderedVisibleIds,
                              currentSelectedIds: selection.selectedIds,
                              anchorId: lastSelectedRowId,
                              clickedId: rowId,
                              targetChecked: e.target.checked,
                              shiftKey,
                            });
                            selection.onChangeSelectedIds(nextSelectedIds);
                            setLastSelectedRowId(nextAnchorId);
                          }}
                          className="mt-0.5 h-5 w-5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                        />
                      </label>
                    )}
                    <div className="min-w-0 flex-1">
                      {renderMobileCard
                        ? renderMobileCard(row, {isActive, isFlashed})
                        : renderDefaultMobileCard(row)}
                    </div>
                  </div>

                  {isExpanded && renderExpandedRow && (
                    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3">
                      {renderExpandedRow(row)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Table View (always shown on >= 768px, or on phones when mobileMode === 'table') */}
          <div
            className={`${
              mobileMode === 'table' ? 'block' : 'hidden md:block'
            } overflow-x-auto overscroll-contain-strict ${
              stickyMaxHeightClass ? `overflow-y-auto ${stickyMaxHeightClass}` : ''
            }`}
          >
            <table className="w-full text-left text-sm border-collapse">
              <thead className="sticky top-0 z-20 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  {selection && (
                    <th
                      scope="col"
                      className={`${headPad} w-10 text-center select-none whitespace-nowrap`}
                    >
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someVisibleSelected;
                        }}
                        aria-label="Select all visible rows"
                        onChange={(e) => {
                          const next = computeSelectAllVisible({
                            orderedVisibleIds,
                            currentSelectedIds: selection.selectedIds,
                            targetChecked: e.target.checked,
                          });
                          selection.onChangeSelectedIds(next);
                          setLastSelectedRowId(null);
                        }}
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                      />
                    </th>
                  )}
                  {visibleColumns.map((col, colIdx) => {
                    const isSortable =
                      col.sortable !== false && Boolean(col.sortValue || col.accessor);
                    const isSorted = sortState?.columnId === col.id;
                    const alignClass =
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                          ? 'text-center'
                          : 'text-left';
                    const isStickyCol = stickyFirstColumn && colIdx === 0;

                    return (
                      <th
                        key={col.id}
                        scope="col"
                        aria-sort={
                          isSortable
                            ? isSorted
                              ? sortState?.direction === 'desc'
                                ? 'descending'
                                : 'ascending'
                              : 'none'
                            : undefined
                        }
                        className={`${headPad} whitespace-nowrap select-none ${alignClass} ${
                          isStickyCol
                            ? 'sticky left-0 z-30 bg-slate-50 shadow-[1px_0_0_0_rgba(226,232,240,1)]'
                            : ''
                        } ${col.headerClassName ?? ''}`}
                      >
                        <div
                          className={`inline-flex items-center gap-1 ${
                            col.align === 'right' ? 'justify-end w-full' : ''
                          }`}
                        >
                          {isSortable ? (
                            <button
                              type="button"
                              onClick={() => toggleSort(col.id)}
                              className={`inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1.5 font-semibold motion-safe:transition-colors whitespace-nowrap ${
                                isSorted ? 'text-emerald-700' : 'text-slate-600 hover:text-slate-900'
                              } ${col.align === 'right' ? 'flex-row-reverse' : ''}`}
                            >
                              <span>{col.header}</span>
                              {isSorted ? (
                                <ArrowUp
                                  className={`h-3.5 w-3.5 text-emerald-600 shrink-0 motion-safe:transition-transform motion-safe:duration-200 ${
                                    sortState.direction === 'desc' ? 'rotate-180' : 'rotate-0'
                                  }`}
                                />
                              ) : (
                                <ArrowUpDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              )}
                            </button>
                          ) : (
                            <span>{col.header}</span>
                          )}
                          {col.headerTooltip && (
                            <span
                              title={col.headerTooltip}
                              aria-label={col.headerTooltip}
                              className="inline-flex items-center text-slate-400 hover:text-slate-600 cursor-help"
                            >
                              <HelpCircle className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedRows.map((row, rowIdx) => {
                  const rowId = resolveRowId(row, rowIdx);
                  const isExpanded = Boolean(renderExpandedRow && expandedRowIds?.[rowId]);
                  const isActive = activeRowId === rowId;
                  const isFlashed = flashedRowId === rowId;
                  const stickyCellBg = isActive
                    ? 'bg-emerald-50'
                    : rowIdx % 2 === 0
                      ? 'bg-white'
                      : 'bg-slate-50';

                  return (
                    <Fragment key={rowId}>
                      <tr
                        ref={(node) => {
                          if (node) {
                            rowElMapRef.current.set(rowId, node);
                          } else {
                            rowElMapRef.current.delete(rowId);
                          }
                        }}
                        data-active-row={isActive ? 'true' : undefined}
                        onClick={() => onRowClick?.(row)}
                        className={`transition-all duration-150 ${
                          isActive
                            ? 'ring-2 ring-inset ring-emerald-500/40 bg-emerald-50/40'
                            : 'odd:bg-white even:bg-slate-50/40 hover:bg-blue-50/35'
                        } ${isFlashed ? 'animate-row-flash' : ''} ${
                          onRowClick ? 'cursor-pointer' : ''
                        } ${rowClassName ? rowClassName(row) : ''}`}
                      >
                        {selection && (
                          <td
                            className={`${cellPad} w-10 text-center align-middle select-none`}
                            onMouseDown={(e) => {
                              lastShiftKeyRef.current = e.shiftKey;
                              if (e.shiftKey && typeof window !== 'undefined') {
                                window.getSelection()?.removeAllRanges();
                              }
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(selection.selectedIds[rowId])}
                              aria-label={`Select row ${rowId}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                lastShiftKeyRef.current = e.shiftKey;
                              }}
                              onChange={(e) => {
                                const shiftKey =
                                  lastShiftKeyRef.current ||
                                  Boolean((e.nativeEvent as MouseEvent | undefined)?.shiftKey);
                                lastShiftKeyRef.current = false;
                                const {nextSelectedIds, nextAnchorId} = computeRangeSelection({
                                  orderedVisibleIds,
                                  currentSelectedIds: selection.selectedIds,
                                  anchorId: lastSelectedRowId,
                                  clickedId: rowId,
                                  targetChecked: e.target.checked,
                                  shiftKey,
                                });
                                selection.onChangeSelectedIds(nextSelectedIds);
                                setLastSelectedRowId(nextAnchorId);
                              }}
                              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                            />
                          </td>
                        )}
                        {visibleColumns.map((col, colIdx) => {
                          const alignClass =
                            col.align === 'right'
                              ? 'text-right'
                              : col.align === 'center'
                                ? 'text-center'
                                : 'text-left';
                          const isStickyCol = stickyFirstColumn && colIdx === 0;
                          return (
                            <td
                              key={col.id}
                              className={`${cellPad} align-middle ${alignClass} ${
                                isStickyCol
                                  ? `sticky left-0 z-10 ${stickyCellBg} shadow-[1px_0_0_0_rgba(241,245,249,1)]`
                                  : ''
                              } ${col.className ?? ''}`}
                            >
                              {col.render(row)}
                            </td>
                          );
                        })}
                      </tr>
                      {isExpanded && renderExpandedRow && (
                        <tr className="bg-slate-50/80">
                          <td
                            colSpan={visibleColumns.length + (selection ? 1 : 0)}
                            className="px-6 py-4"
                          >
                            {renderExpandedRow(row)}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {totalCount > 0 && !hidePagination && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 sm:px-5 py-3 text-xs text-slate-600">
          <div className="tabular-nums">
            Showing <span className="font-semibold text-slate-900">{startIndex}</span>–
            <span className="font-semibold text-slate-900">{endIndex}</span> of{' '}
            <span className="font-semibold text-slate-900">{totalCount}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <label className="inline-flex items-center gap-2">
              <span className="text-slate-500 whitespace-nowrap">Rows</span>
              <select
                aria-label="Rows per page"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="min-h-[44px] md:min-h-[32px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 tabular-nums text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
              >
                {pageSizeOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </label>

            {totalPages > 1 && (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex min-h-[44px] md:min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap motion-safe:transition-colors"
                >
                  <ChevronLeft className="h-4 w-4 md:h-3.5 md:w-3.5" />
                  <span>Prev</span>
                </button>
                <span className="px-2 tabular-nums text-xs text-slate-700 whitespace-nowrap">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex min-h-[44px] md:min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap motion-safe:transition-colors"
                >
                  <span>Next</span>
                  <ChevronRight className="h-4 w-4 md:h-3.5 md:w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Single fixed bulk action bar, with reserved page space to avoid overlap */}
      {hasBulkBarCandidate && (
        <div
          ref={bulkBarRef}
          className="fixed left-3 right-3 bottom-[var(--mobile-nav-h)] md:left-auto md:right-6 md:bottom-4 z-30 rounded-xl border border-slate-200 bg-white/95 backdrop-blur-md shadow-lg overflow-hidden animate-sheet-up print:hidden empty:hidden"
        >
          {mobileBulkBar ?? inlineBulkBar}
        </div>
      )}
    </div>
  );

  if (!isSidebarLayout) {
    return tableCardContent;
  }

  return (
    <div className="flex flex-col lg:flex-row lg:items-start gap-4">
      {sidebarOpen && (
        <aside
          aria-label="Table filters"
          className="hidden 2xl:block w-56 shrink-0 sticky top-[72px] rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]"
        >
          {renderSidebarFilterControls()}
        </aside>
      )}

      <div className="flex-1 min-w-0">{tableCardContent}</div>

      {mobileFilterDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex 2xl:hidden bg-slate-900/40 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Table filters drawer"
          onClick={() => setMobileFilterDrawerOpen(false)}
        >
          <div
            className="w-80 max-w-[88vw] h-full flex flex-col bg-white shadow-2xl animate-modal-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 shrink-0">
              <span className="text-sm font-bold text-slate-900">Filter</span>
              <button
                type="button"
                onClick={() => setMobileFilterDrawerOpen(false)}
                aria-label="Close filters"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {renderSidebarFilterControls()}
            </div>
            <div className="shrink-0 border-t border-slate-100 bg-white px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  clearAllFilters();
                  onClearExternalFilters?.();
                }}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setMobileFilterDrawerOpen(false)}
                className="min-h-[44px] flex-1 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

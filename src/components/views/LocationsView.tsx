import {ArrowRightLeft, Eye, MapPin, Pencil, Plus, Trash2} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {DeleteLocationModal} from '@/src/components/locations/DeleteLocationModal';
import {LocationCardsModal} from '@/src/components/locations/LocationCardsModal';
import {
  LocationFormDrawer,
  type LocationSavePayload,
} from '@/src/components/locations/LocationFormDrawer';
import {DataTable, type DataTableColumn} from '@/src/components/ui/DataTable';
import {useToast} from '@/src/components/ui/ToastProvider';
import {
  autoSpacePickSequences,
  sortLocationsByPickSequence,
} from '@/src/lib/locations/chaosInventory';
import {
  computeLocationsSummary,
  getLocationStatus,
  getNextOpenSlotDisplay,
  type LocationStatusKind,
} from '@/src/lib/locations/helpers';
import type {StorageLocation, TenantWorkspace} from '@/src/types/domain';

export interface LocationsViewProps {
  workspace: TenantWorkspace;
  initialOpenCreateDrawer?: boolean;
  onCreateDrawerPresetConsumed?: () => void;
  onOpenLocationTransfer?: () => void;
  onAllocateNextSlot: (locationId: string) => Promise<string>;
  onCreateLocation: (payload: {
    name: string;
    prefix: string;
    zone: string;
    maxCapacity: number;
    nextPrefix: string | null;
    pickSequence?: number;
    slotCapacity?: number | null;
  }) => Promise<void>;
  onUpdateLocation: (location: StorageLocation) => Promise<void>;
  onDeleteLocation: (
    locationId: string,
    destinationLocationId?: string | null,
  ) => Promise<void>;
}

type SummaryFilter = 'all' | 'full';

function statusTextClasses(status: LocationStatusKind): string {
  if (status === 'full') {
    return 'text-red-700 bg-red-50 border-red-200';
  }
  if (status === 'almost_full') {
    return 'text-amber-800 bg-amber-50 border-amber-200';
  }
  return 'text-emerald-800 bg-emerald-50 border-emerald-200';
}

function progressBarColor(status: LocationStatusKind): string {
  if (status === 'full') {
    return 'bg-amber-500';
  }
  if (status === 'almost_full') {
    return 'bg-amber-500';
  }
  return 'bg-blue-600';
}

export function LocationsView({
  workspace,
  initialOpenCreateDrawer,
  onCreateDrawerPresetConsumed,
  onOpenLocationTransfer,
  onAllocateNextSlot,
  onCreateLocation,
  onUpdateLocation,
  onDeleteLocation,
}: LocationsViewProps) {
  const {pushToast} = useToast();
  const [summaryFilter, setSummaryFilter] = useState<SummaryFilter>('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingLocation, setEditingLocation] = useState<StorageLocation | null>(null);
  const [deletingLocation, setDeletingLocation] = useState<StorageLocation | null>(null);
  const [viewingLocation, setViewingLocation] = useState<StorageLocation | null>(null);
  const [allocatingId, setAllocatingId] = useState<string | null>(null);
  const [autoSpacing, setAutoSpacing] = useState(false);

  useEffect(() => {
    if (initialOpenCreateDrawer) {
      setEditingLocation(null);
      setDrawerOpen(true);
      onCreateDrawerPresetConsumed?.();
    }
  }, [initialOpenCreateDrawer, onCreateDrawerPresetConsumed]);

  const summary = useMemo(
    () => computeLocationsSummary(workspace.storageLocations),
    [workspace.storageLocations],
  );

  const filteredLocations = useMemo(() => {
    const sorted = sortLocationsByPickSequence(workspace.storageLocations);
    if (summaryFilter === 'full') {
      return sorted.filter((loc) => getLocationStatus(loc).status === 'full');
    }
    return sorted;
  }, [workspace.storageLocations, summaryFilter]);

  const handleAutoSpacePickOrder = async () => {
    if (workspace.storageLocations.length === 0) return;
    setAutoSpacing(true);
    try {
      const spaced = autoSpacePickSequences(workspace.storageLocations, 10, 1000);
      const changed = spaced.filter((loc) => {
        const prev = workspace.storageLocations.find((o) => o.id === loc.id);
        return (prev?.pick_sequence ?? 1000) !== loc.pick_sequence;
      });
      for (const loc of changed) {
        await onUpdateLocation({
          ...loc,
          updated_at: new Date().toISOString(),
        });
      }
      pushToast({
        tone: 'success',
        title: 'Pick order auto-spaced by 10s',
        description: `Updated ${changed.length} storage location(s) starting at 1000.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to update pick order',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setAutoSpacing(false);
    }
  };

  const openCreateDrawer = () => {
    setEditingLocation(null);
    setDrawerOpen(true);
  };

  const openEditDrawer = (loc: StorageLocation) => {
    setEditingLocation(loc);
    setDrawerOpen(true);
  };

  const handleSaveLocation = async (
    payload: LocationSavePayload,
    target: StorageLocation | null,
  ) => {
    if (target) {
      await onUpdateLocation({
        ...target,
        name: payload.name,
        prefix: payload.prefix,
        zone: payload.zone,
        max_capacity: payload.maxCapacity,
        slot_capacity: payload.slotCapacity ?? payload.maxCapacity,
        pick_sequence: payload.pickSequence ?? target.pick_sequence ?? 1000,
        next_prefix: payload.nextPrefix,
        updated_at: new Date().toISOString(),
      });
      pushToast({
        tone: 'success',
        title: 'Location updated',
        description: `Saved changes to ${payload.name} (limit ${payload.maxCapacity.toLocaleString('en-US')} cards).`,
      });
    } else {
      await onCreateLocation(payload);
      pushToast({
        tone: 'success',
        title: 'Location created',
        description: `${payload.name} is ready for slot assignments starting at ${payload.prefix}-001.`,
      });
    }
  };

  const handleReserveNextSlot = async (loc: StorageLocation) => {
    setAllocatingId(loc.id);
    try {
      const allocated = await onAllocateNextSlot(loc.id);
      pushToast({
        tone: 'success',
        title: `Reserved slot ${allocated}`,
        description: `Allocated next open slot from ${loc.name}.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to reserve slot',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setAllocatingId(null);
    }
  };

  const handleConfirmDelete = async (
    locationId: string,
    destinationLocationId: string | null,
  ) => {
    const source = workspace.storageLocations.find((l) => l.id === locationId);
    const destination = destinationLocationId
      ? workspace.storageLocations.find((l) => l.id === destinationLocationId)
      : null;

    await onDeleteLocation(locationId, destinationLocationId);

    if (destination && source) {
      pushToast({
        tone: 'success',
        title: 'Cards reassigned & location removed',
        description: `Moved cards from ${source.name} into ${destination.name} with sequential slots.`,
      });
    } else if (source) {
      pushToast({
        tone: 'info',
        title: 'Location removed',
        description: `Deleted ${source.name}.`,
      });
    }
  };

  const columns: DataTableColumn<StorageLocation>[] = [
    {
      id: 'pick_sequence',
      header: 'Pick Order',
      accessor: (loc) => String(loc.pick_sequence ?? 1000),
      sortValue: (loc) => loc.pick_sequence ?? 1000,
      sortType: 'number',
      render: (loc) => (
        <span className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono-tabular text-xs font-semibold tabular-nums text-slate-700">
          {loc.pick_sequence ?? 1000}
        </span>
      ),
    },
    {
      id: 'name',
      header: 'Box / Binder',
      accessor: (loc) => `${loc.name} ${loc.zone} ${loc.prefix}`,
      sortValue: (loc) => loc.name,
      hideable: false,
      render: (loc) => {
        const zoneLabel =
          loc.zone === 'pick_face'
            ? 'Pick Face'
            : loc.zone === 'overstock'
              ? 'Overstock'
              : loc.zone === 'buylist'
                ? 'Buylist'
                : loc.zone === 'bulk'
                  ? 'Bulk'
                  : loc.zone || 'Pick Face';
        return (
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900">{loc.name}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
              <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {zoneLabel}
              </span>
            </div>
          </div>
        );
      },
    },
    {
      id: 'prefix',
      header: 'Slot Label',
      accessor: (loc) => `${loc.prefix} ${loc.next_prefix ?? ''}`,
      sortValue: (loc) => loc.prefix,
      sortType: 'slot',
      render: (loc) => (
        <div className="whitespace-nowrap">
          <div className="font-mono-tabular text-sm font-semibold text-slate-900">
            {loc.prefix}
          </div>
          {loc.next_prefix &&
            workspace.storageLocations.some(
              (other) =>
                other.id !== loc.id &&
                other.prefix.toUpperCase() === loc.next_prefix!.toUpperCase(),
            ) && (
              <div className="font-mono-tabular text-xs text-slate-500 mt-0.5">
                Full → {loc.next_prefix}
              </div>
            )}
        </div>
      ),
    },
    {
      id: 'usage',
      header: 'Cards / Limit',
      accessor: (loc) => {
        const st = getLocationStatus(loc);
        return `${st.used}/${st.capacity} ${st.label}`;
      },
      sortValue: (loc) => loc.last_sequence_num / Math.max(1, loc.max_capacity),
      sortType: 'number',
      render: (loc) => {
        const st = getLocationStatus(loc);
        return (
          <button
            type="button"
            onClick={() => openEditDrawer(loc)}
            title="Click to edit card limit"
            className="group inline-flex flex-col items-start gap-1.5 rounded-lg px-2 py-1.5 -ml-2 text-left hover:bg-slate-100/80 transition-colors min-w-[152px]"
          >
            <div className="inline-flex items-center gap-2 whitespace-nowrap">
              <span
                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-semibold leading-none ${statusTextClasses(
                  st.status,
                )}`}
              >
                {st.label}
              </span>
              <span className="tabular-nums text-xs font-semibold text-slate-900 group-hover:text-emerald-700 transition-colors">
                {st.used.toLocaleString('en-US')} / {st.capacity.toLocaleString('en-US')} ({st.percent}%)
              </span>
            </div>
            <div className="h-1.5 w-32 rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full transition-all duration-150 ${progressBarColor(st.status)}`}
                style={{width: `${st.percent}%`}}
              />
            </div>
          </button>
        );
      },
    },
    {
      id: 'next_slot',
      header: 'Next Open Slot',
      accessor: (loc) => getNextOpenSlotDisplay(loc).label,
      sortValue: (loc) => getNextOpenSlotDisplay(loc).code,
      sortType: 'slot',
      render: (loc) => {
        const nextSlot = getNextOpenSlotDisplay(loc);
        const cleanPrefix = (loc.prefix || loc.name || 'LOC').toUpperCase();
        const internalSkuSample = `DL-${cleanPrefix}-${String(loc.last_sequence_num + 1).padStart(3, '0')}`;
        return (
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span
              className={`font-mono-tabular text-xs font-semibold whitespace-nowrap ${
                nextSlot.isOverflow ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {nextSlot.label}
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium text-slate-600">
              {internalSkuSample}
            </span>
          </div>
        );
      },
    },
    {
      id: 'actions',
      header: 'Actions',
      sortable: false,
      hideable: false,
      align: 'right',
      render: (loc) => {
        const isAllocating = allocatingId === loc.id;
        return (
          <div className="inline-flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setViewingLocation(loc)}
              className="inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100/80 transition-colors whitespace-nowrap"
            >
              <Eye className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              <span>View Cards</span>
            </button>
            <button
              type="button"
              disabled={isAllocating}
              onClick={() => void handleReserveNextSlot(loc)}
              className="inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <MapPin className="h-3.5 w-3.5 text-blue-600 shrink-0" />
              <span>{isAllocating ? 'Reserving...' : 'Next Slot'}</span>
            </button>
            <button
              type="button"
              onClick={() => openEditDrawer(loc)}
              className="inline-flex min-h-[44px] md:min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Pencil className="h-3.5 w-3.5 text-slate-500 shrink-0" />
              <span>Edit Limit</span>
            </button>
            <button
              type="button"
              onClick={() => setDeletingLocation(loc)}
              aria-label={`Delete ${loc.name}`}
              title={`Delete ${loc.name}`}
              className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[36px] md:min-w-[36px] items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600 transition-colors"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        );
      },
    },
  ];

  const renderMobileLocationCard = (loc: StorageLocation) => {
    const st = getLocationStatus(loc);
    const nextSlot = getNextOpenSlotDisplay(loc);
    const isAllocating = allocatingId === loc.id;

    return (
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900">{loc.name}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              <span>{loc.zone}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular font-semibold text-slate-700">
                Label {loc.prefix}
              </span>
              {loc.next_prefix &&
                workspace.storageLocations.some(
                  (other) =>
                    other.id !== loc.id &&
                    other.prefix.toUpperCase() === loc.next_prefix!.toUpperCase(),
                ) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular text-slate-500">
                      Full → {loc.next_prefix}
                    </span>
                  </>
                )}
            </div>
          </div>
          <span
            className={`shrink-0 inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${statusTextClasses(
              st.status,
            )}`}
          >
            {st.label}
          </span>
        </div>

        {/* Capacity Progress Bar */}
        <button
          type="button"
          onClick={() => openEditDrawer(loc)}
          className="w-full text-left rounded-lg border border-slate-100 bg-slate-50/80 px-3 py-2.5 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-600">Cards / Limit</span>
            <span className="font-mono-tabular font-semibold text-slate-900">
              {st.used.toLocaleString('en-US')} / {st.capacity.toLocaleString('en-US')} ({st.percent}%)
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200/80 overflow-hidden">
            <div
              className={`h-full transition-all duration-150 ${progressBarColor(st.status)}`}
              style={{width: `${st.percent}%`}}
            />
          </div>
        </button>

        {/* Next Open Slot */}
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-500">Next Open Slot</span>
          <span
            className={`font-mono-tabular font-semibold ${
              nextSlot.isOverflow ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {nextSlot.label}
          </span>
        </div>

        {/* Thumb-friendly action bar */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => setViewingLocation(loc)}
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100/80 transition-colors whitespace-nowrap"
          >
            <Eye className="h-4 w-4 text-emerald-700 shrink-0" />
            <span>View Cards</span>
          </button>
          <button
            type="button"
            disabled={isAllocating}
            onClick={() => void handleReserveNextSlot(loc)}
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <MapPin className="h-4 w-4 text-blue-600 shrink-0" />
            <span>{isAllocating ? 'Reserving...' : 'Next Slot'}</span>
          </button>
          <button
            type="button"
            onClick={() => openEditDrawer(loc)}
            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <Pencil className="h-4 w-4 text-slate-500 shrink-0" />
            <span>Edit Limit</span>
          </button>
          <button
            type="button"
            onClick={() => setDeletingLocation(loc)}
            aria-label={`Delete ${loc.name}`}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-600 hover:border-red-200 transition-colors shrink-0"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Clickable 3-Stat Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <button
          type="button"
          onClick={() => setSummaryFilter('all')}
          className={`text-left rounded-2xl border bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] hover:shadow-md motion-safe:transition-all min-h-[84px] ${
            summaryFilter === 'all'
              ? 'border-slate-200 bg-emerald-50/25 ring-1 ring-emerald-500/20'
              : 'border-slate-200/80 hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-semibold text-slate-500">Total Boxes &amp; Binders</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="tabular-nums text-2xl font-bold text-slate-900">
              {summary.totalBoxes.toLocaleString('en-US')}
            </span>
            <span className="text-xs font-medium text-emerald-700">
              {summaryFilter === 'all' ? 'Showing all' : 'Show all'}
            </span>
          </div>
        </button>

        <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] min-h-[84px]">
          <div className="text-xs font-semibold text-slate-500">Cards Stored</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="tabular-nums text-2xl font-bold text-slate-900">
              {summary.totalUsed.toLocaleString('en-US')} /{' '}
              {summary.totalCapacity.toLocaleString('en-US')}
            </span>
            <span className="tabular-nums text-xs font-medium text-slate-500">
              {summary.totalCapacity > 0
                ? `${Math.min(100, Math.round((summary.totalUsed / summary.totalCapacity) * 100))}% used`
                : '0% used'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            setSummaryFilter((prev) => (prev === 'full' ? 'all' : 'full'))
          }
          className={`text-left rounded-2xl border bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] hover:shadow-md motion-safe:transition-all min-h-[84px] ${
            summaryFilter === 'full'
              ? 'border-amber-400 ring-2 ring-amber-500/20 bg-amber-50/30'
              : 'border-slate-200/80 hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-semibold text-slate-500">Full Boxes</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span
              className={`tabular-nums text-2xl font-bold ${
                summary.fullCount > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {summary.fullCount.toLocaleString('en-US')}
            </span>
            <span
              className={`text-xs font-medium ${
                summary.fullCount > 0 || summaryFilter === 'full'
                  ? 'text-amber-800'
                  : 'text-emerald-700'
              }`}
            >
              {summaryFilter === 'full'
                ? 'Filtered · Click to show all'
                : summary.fullCount > 0
                  ? 'Click to filter full'
                  : 'All boxes have room'}
            </span>
          </div>
        </button>
      </div>

      {/* Main Storage Table */}
      <DataTable
        title="Storage Boxes & Binders"
        subtitle="Organize where your cards live, set how many cards fit in each box, and see the next open slot."
        rows={filteredLocations}
        columns={columns}
        getRowId={(loc) => loc.id}
        searchPlaceholder="Search box name, room, or slot label..."
        initialSort={{columnId: 'pick_sequence', direction: 'asc'}}
        defaultDensity="comfortable"
        defaultPageSize={25}
        renderMobileCard={(loc) => renderMobileLocationCard(loc)}
        emptyTitle="No storage boxes yet"
        emptyDescription="Add your first cabinet, binder, or row box so DeckLedger can assign numbered slots automatically."
        emptySearchTitle="No boxes match your search"
        emptySearchDescription={
          summaryFilter === 'full'
            ? 'No full boxes matched your search. Clear your search or switch back to all boxes.'
            : 'Try another box name, room, or slot label, or clear your search to see every box.'
        }
        clearFiltersLabel="Clear Search"
        hasExternalFilter={summaryFilter !== 'all'}
        onClearExternalFilters={() => setSummaryFilter('all')}
        emptyAction={
          workspace.storageLocations.length === 0 ? (
            <button
              type="button"
              onClick={openCreateDrawer}
              className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>New Location</span>
            </button>
          ) : undefined
        }
        toolbarRight={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={autoSpacing || workspace.storageLocations.length === 0}
              onClick={() => void handleAutoSpacePickOrder()}
              title="Re-number pick_sequence by 10s (1000, 1010, 1020...)"
              className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 motion-safe:transition-colors whitespace-nowrap"
            >
              <span>{autoSpacing ? 'Spacing...' : 'Auto-space by 10s'}</span>
            </button>
            {onOpenLocationTransfer && (
              <button
                type="button"
                onClick={onOpenLocationTransfer}
                title="Move cards to a show binder or another room"
                className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors whitespace-nowrap"
              >
                <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" />
                <span>Transfer Manifest</span>
              </button>
            )}
            <button
              type="button"
              onClick={openCreateDrawer}
              className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors whitespace-nowrap"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span>New Location</span>
            </button>
          </div>
        }
      />

      {/* New / Edit Location Slide-Over Drawer */}
      <LocationFormDrawer
        open={drawerOpen}
        editingLocation={editingLocation}
        existingLocations={workspace.storageLocations}
        inventoryItems={workspace.inventoryItems}
        onClose={() => {
          setDrawerOpen(false);
          setEditingLocation(null);
        }}
        onSave={handleSaveLocation}
      />

      {/* Safe Delete & Reassign Confirmation Modal */}
      <DeleteLocationModal
        location={deletingLocation}
        allLocations={workspace.storageLocations}
        inventoryItems={workspace.inventoryItems}
        onClose={() => setDeletingLocation(null)}
        onConfirmDelete={handleConfirmDelete}
      />

      {/* Location Inventory Popup Modal */}
      <LocationCardsModal
        location={viewingLocation}
        workspace={workspace}
        onClose={() => setViewingLocation(null)}
      />
    </div>
  );
}

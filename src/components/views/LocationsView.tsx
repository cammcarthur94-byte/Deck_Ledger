import {
  ArrowRightLeft,
  Box,
  ChevronDown,
  ChevronRight,
  Eye,
  Layers,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  Printer,
  Search,
  SkipForward,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {
  ChaosStreamModal,
  type ChaosStreamSavePayload,
} from '@/src/components/locations/ChaosStreamModal';
import {DeleteLocationModal} from '@/src/components/locations/DeleteLocationModal';
import {
  DividerLabelPrintModal,
  type DividerLabelPrintPreset,
} from '@/src/components/locations/DividerLabelPrintModal';
import {LocationCardsModal} from '@/src/components/locations/LocationCardsModal';
import {
  LocationFormDrawer,
  type LocationSavePayload,
} from '@/src/components/locations/LocationFormDrawer';
import {DataTable, type DataTableColumn} from '@/src/components/ui/DataTable';
import {PageHeaderCard} from '@/src/components/ui/PageHeaderCard';
import {useToast} from '@/src/components/ui/ToastProvider';
import {findMissingLocationItems} from '@/src/lib/inventory/cleanup';
import {
  advanceChaosStreamPosition,
  compareChaosLocations,
  createInitialStreamBin,
  formatChaosCode,
  getStreamBoxLabel,
  parseChaosCode,
} from '@/src/lib/locations/chaosAllocator';
import {
  sortLocationsByPickSequence,
} from '@/src/lib/locations/chaosInventory';
import {
  computeLocationsSummary,
  getLocationStatus,
  getNextOpenSlotDisplay,
  type LocationStatusKind,
} from '@/src/lib/locations/helpers';
import type {ChaosStream, StorageLocation, TenantWorkspace} from '@/src/types/domain';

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
  onSaveChaosStream?: (stream: ChaosStream) => Promise<void>;
  onDeleteChaosStream?: (streamId: string) => Promise<void>;
  onAutoAssignUnassigned?: () => Promise<{assignedCount: number; skippedCount: number}>;
}

type SummaryFilter = 'all' | 'open' | 'full';

/**
 * Formats stream names like "pokemon singles" -> "Pokemon Singles" while
 * preserving uppercase acronyms such as "MTG", "TCG", or "PSA".
 */
export function formatStreamTitle(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return 'Chaos Stream';
  return trimmed
    .split(/\s+/)
    .map((word) => {
      if (word.length >= 2 && word === word.toUpperCase() && /[A-Z]/.test(word)) {
        return word;
      }
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

/**
 * Drops a trailing " · <slot code>" suffix that auto-allocated chaos bins
 * include in their name, since the Slot Label column already shows the code.
 */
function displayLocationName(loc: Pick<StorageLocation, 'name' | 'prefix'>): string {
  const name = (loc.name || '').trim();
  const prefix = (loc.prefix || '').trim();
  if (!prefix) return name;
  const suffix = ` · ${prefix}`;
  return name.toLowerCase().endsWith(suffix.toLowerCase())
    ? name.slice(0, -suffix.length).trim()
    : name;
}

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
  onSaveChaosStream,
  onDeleteChaosStream,
  onAutoAssignUnassigned,
}: LocationsViewProps) {
  const {pushToast} = useToast();
  const [summaryFilter, setSummaryFilter] = useState<SummaryFilter>('all');
  const [prefixFilter, setPrefixFilter] = useState<string>('all');
  const [boxFilter, setBoxFilter] = useState<string>('all');
  const [groupByBox, setGroupByBox] = useState<boolean>(false);
  const [groupSearch, setGroupSearch] = useState<string>('');
  const [expandedBoxes, setExpandedBoxes] = useState<Record<string, boolean>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingLocation, setEditingLocation] = useState<StorageLocation | null>(null);
  const [deletingLocation, setDeletingLocation] = useState<StorageLocation | null>(null);
  const [viewingLocation, setViewingLocation] = useState<StorageLocation | null>(null);
  const [streamModalOpen, setStreamModalOpen] = useState(false);
  const [pendingDeleteStreamId, setPendingDeleteStreamId] = useState<string | null>(null);
  const [deletingStreamId, setDeletingStreamId] = useState<string | null>(null);
  const [editingStream, setEditingStream] = useState<ChaosStream | null>(null);
  const [labelPrintPreset, setLabelPrintPreset] =
    useState<DividerLabelPrintPreset | null>(null);
  const [allocatingId, setAllocatingId] = useState<string | null>(null);
  const [autoAssigning, setAutoAssigning] = useState(false);
  const [actionMenu, setActionMenu] = useState<{
    id: string;
    top: number;
    right: number;
  } | null>(null);

  useEffect(() => {
    if (!actionMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest?.('[data-location-actions-menu]')) return;
      setActionMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActionMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [actionMenu]);

  const actionMenuLocation = actionMenu
    ? workspace.storageLocations.find((loc) => loc.id === actionMenu.id) ?? null
    : null;

  const toggleActionMenu = (loc: StorageLocation, button: HTMLElement) => {
    setActionMenu((prev) => {
      if (prev?.id === loc.id) return null;
      const rect = button.getBoundingClientRect();
      return {
        id: loc.id,
        top: rect.bottom + 4,
        right: Math.max(8, window.innerWidth - rect.right),
      };
    });
  };

  const renderActionMenuButton = (loc: StorageLocation) => (
    <button
      type="button"
      data-location-actions-menu
      aria-label={`More actions for ${loc.name}`}
      aria-haspopup="menu"
      aria-expanded={actionMenu?.id === loc.id}
      onClick={(e) => {
        e.stopPropagation();
        toggleActionMenu(loc, e.currentTarget);
      }}
      className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[34px] md:min-w-[34px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
    >
      <MoreHorizontal className="h-4 w-4" />
    </button>
  );

  useEffect(() => {
    if (initialOpenCreateDrawer) {
      setEditingLocation(null);
      setDrawerOpen(true);
      onCreateDrawerPresetConsumed?.();
    }
  }, [initialOpenCreateDrawer, onCreateDrawerPresetConsumed]);

  const summary = useMemo(
    () => computeLocationsSummary(workspace.storageLocations, workspace.inventoryItems),
    [workspace.storageLocations, workspace.inventoryItems],
  );

  const chaosStreams = useMemo(
    () =>
      (workspace.chaosStreams ?? [])
        .slice()
        .sort((a, b) => a.priority - b.priority || a.prefix.localeCompare(b.prefix)),
    [workspace.chaosStreams],
  );

  const availablePrefixes = useMemo(() => {
    const set = new Set<string>();
    for (const loc of workspace.storageLocations) {
      const p = loc.prefix.includes('-') ? loc.prefix.split('-')[0] : loc.prefix;
      if (p) set.add(p.toUpperCase());
    }
    return Array.from(set).sort();
  }, [workspace.storageLocations]);

  const availableBoxes = useMemo(() => {
    const set = new Set<string>();
    for (const loc of workspace.storageLocations) {
      const lbl = loc.box_label ?? (loc.box_number != null ? String(loc.box_number) : null);
      if (lbl) set.add(lbl);
    }
    const collator = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'});
    return Array.from(set).sort((a, b) => collator.compare(a, b));
  }, [workspace.storageLocations]);

  const filteredLocations = useMemo(() => {
    const sorted = sortLocationsByPickSequence(workspace.storageLocations)
      .slice()
      .sort((a, b) => {
        const aHasBox = a.box_label != null || a.box_number != null;
        const bHasBox = b.box_label != null || b.box_number != null;
        if (aHasBox && bHasBox) {
          return compareChaosLocations(a, b);
        }
        return (a.pick_sequence ?? 1000) - (b.pick_sequence ?? 1000);
      });

    return sorted.filter((loc) => {
      if (summaryFilter === 'full' && getLocationStatus(loc, workspace.inventoryItems).status !== 'full') {
        return false;
      }
      if (
        summaryFilter === 'open' &&
        (loc.is_closed || getLocationStatus(loc, workspace.inventoryItems).status === 'full')
      ) {
        return false;
      }
      if (prefixFilter !== 'all') {
        const p = (loc.prefix.includes('-') ? loc.prefix.split('-')[0] : loc.prefix).toUpperCase();
        if (p !== prefixFilter) return false;
      }
      const locBox = loc.box_label ?? (loc.box_number != null ? String(loc.box_number) : '');
      if (boxFilter !== 'all' && locBox !== boxFilter) {
        return false;
      }
      return true;
    });
  }, [workspace.storageLocations, workspace.inventoryItems, summaryFilter, prefixFilter, boxFilter]);

  const unassignedItems = useMemo(
    () => findMissingLocationItems(workspace.inventoryItems),
    [workspace.inventoryItems],
  );

  const unassignedCopies = useMemo(
    () =>
      unassignedItems.reduce(
        (sum, item) => sum + Math.max(0, item.quantity || 0),
        0,
      ),
    [unassignedItems],
  );

  interface BoxGroup {
    key: string;
    prefixRoot: string;
    boxLabel: string | null;
    title: string;
    streamName?: string;
    bins: StorageLocation[];
    totalCards: number;
    totalCapacity: number;
    maxBinsPerBox: number | null;
    isFull: boolean;
  }

  const boxGroups = useMemo<BoxGroup[]>(() => {
    const q = groupSearch.trim().toLowerCase();
    const map = new Map<string, BoxGroup>();
    const streamById = new Map(chaosStreams.map((s) => [s.id, s]));
    const streamByPrefix = new Map(
      chaosStreams.map((s) => [s.prefix.toUpperCase(), s]),
    );

    for (const loc of filteredLocations) {
      if (q) {
        const hay = `${loc.name} ${loc.prefix} ${loc.zone}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const parsed = parseChaosCode(loc.prefix);
      const prefixRoot = parsed
        ? parsed.prefix
        : (loc.prefix.includes('-') ? loc.prefix.split('-')[0] : loc.prefix).toUpperCase();
      const boxLabel =
        loc.box_label ??
        (loc.box_number != null ? String(loc.box_number) : parsed?.boxLabel ?? null);
      const key = boxLabel ? `${prefixRoot}::${boxLabel}` : `manual::${prefixRoot}`;
      const matchedStream =
        (loc.stream_id ? streamById.get(loc.stream_id) : undefined) ??
        streamByPrefix.get(prefixRoot);

      let group = map.get(key);
      if (!group) {
        group = {
          key,
          prefixRoot,
          boxLabel,
          title: boxLabel ? `${prefixRoot} · Box ${boxLabel}` : `${prefixRoot} · Manual Boxes`,
          streamName: matchedStream ? formatStreamTitle(matchedStream.name) : undefined,
          bins: [],
          totalCards: 0,
          totalCapacity: 0,
          maxBinsPerBox: matchedStream?.max_bins_per_box ?? null,
          isFull: true,
        };
        map.set(key, group);
      }
      group.bins.push(loc);
      const st = getLocationStatus(loc, workspace.inventoryItems);
      group.totalCards += st.used;
      group.totalCapacity += st.capacity;
      if (!loc.is_closed && st.status !== 'full') {
        group.isFull = false;
      }
    }

    const groups = Array.from(map.values());
    for (const g of groups) {
      if (g.maxBinsPerBox != null && g.bins.length < g.maxBinsPerBox) {
        g.isFull = false;
      }
    }
    return groups;
  }, [filteredLocations, chaosStreams, groupSearch]);

  const handleAutoAssign = async () => {
    if (!onAutoAssignUnassigned || unassignedItems.length === 0 || autoAssigning) return;
    setAutoAssigning(true);
    try {
      const result = await onAutoAssignUnassigned();
      if (result.assignedCount > 0) {
        pushToast({
          tone: 'success',
          title: `Auto-assigned ${result.assignedCount} card${result.assignedCount === 1 ? '' : 's'}`,
          description:
            result.skippedCount > 0
              ? `${result.skippedCount} item(s) did not match an active Chaos Box rule.`
              : 'Assigned to matching Chaos Box dividers.',
        });
      } else {
        pushToast({
          tone: 'info',
          title: 'No matching Chaos Box rules found',
          description:
            'Add a matching or Default Chaos Box Prefix to auto-assign these cards.',
        });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Auto-assign failed',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setAutoAssigning(false);
    }
  };

  const openPrintLabelsForStream = (stream: ChaosStream) => {
    setLabelPrintPreset({
      prefix: stream.prefix,
      boxLabel: getStreamBoxLabel(stream),
      startBin: Math.max(1, stream.current_bin_number || 1),
      count: 20,
      binPadding: stream.bin_padding || 4,
      streamName: formatStreamTitle(stream.name),
    });
  };

  const openPrintLabelsForLocation = (loc: StorageLocation) => {
    const parsed = parseChaosCode(loc.prefix);
    if (parsed) {
      const parts = loc.prefix.split('-');
      const pad = parts[parts.length - 1]?.length || 4;
      setLabelPrintPreset({
        prefix: parsed.prefix,
        boxLabel: parsed.boxLabel,
        startBin: parsed.binNumber,
        count: 1,
        binPadding: Math.max(1, Math.min(8, pad)),
        streamName: loc.name,
      });
      return;
    }
    setLabelPrintPreset({
      prefix: loc.prefix,
      boxLabel: loc.box_label ?? (loc.box_number != null ? String(loc.box_number) : '1'),
      startBin: loc.bin_number ?? 1,
      count: 1,
      binPadding: 4,
      streamName: loc.name,
      singleCodeOverride: loc.prefix,
    });
  };

  const openPrintLabelsForBoxGroup = (group: {
    prefixRoot: string;
    boxLabel: string | null;
    streamName?: string;
    bins: StorageLocation[];
  }) => {
    if (!group.boxLabel) {
      const first = group.bins[0];
      if (first) openPrintLabelsForLocation(first);
      return;
    }
    const firstBin = group.bins[0];
    const parsedFirst = firstBin ? parseChaosCode(firstBin.prefix) : null;
    const pad = firstBin?.prefix.split('-').pop()?.length ?? 4;
    setLabelPrintPreset({
      prefix: group.prefixRoot,
      boxLabel: group.boxLabel,
      startBin: parsedFirst?.binNumber ?? firstBin?.bin_number ?? 1,
      count: Math.max(1, group.bins.length || 20),
      binPadding: Math.max(1, Math.min(8, pad)),
      streamName: group.streamName,
    });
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

  const handleSaveChaosStreamPayload = async (
    payload: ChaosStreamSavePayload,
    editing: ChaosStream | null,
  ) => {
    if (!onSaveChaosStream) return;
    const now = new Date().toISOString();
    const stream: ChaosStream = editing
      ? {
          ...editing,
          ...payload,
          updated_at: now,
        }
      : {
          id: crypto.randomUUID(),
          org_id: workspace.organization.id,
          ...payload,
          created_at: now,
          updated_at: now,
        };
    await onSaveChaosStream(stream);
    if (!editing) {
      const initialBin = createInitialStreamBin(stream, now);
      await onUpdateLocation(initialBin);
    }
    pushToast({
      tone: 'success',
      title: editing ? `Updated ${stream.prefix} stream` : `Created ${stream.prefix} box prefix`,
      description: `Active slot: ${formatChaosCode(stream.prefix, getStreamBoxLabel(stream), stream.current_bin_number, stream.bin_padding)}`,
    });
  };

  const handleAdvanceStream = async (stream: ChaosStream, mode: 'next_bin' | 'new_box') => {
    if (!onSaveChaosStream) return;
    const now = new Date().toISOString();
    const currentBox = getStreamBoxLabel(stream);
    const currentCode = formatChaosCode(
      stream.prefix,
      currentBox,
      stream.current_bin_number,
      stream.bin_padding,
    );
    const activeBin = workspace.storageLocations.find((b) => {
      const bBox = b.box_label ?? (b.box_number != null ? String(b.box_number) : null);
      return (
        (b.stream_id === stream.id &&
          bBox?.toUpperCase() === currentBox.toUpperCase() &&
          b.bin_number === stream.current_bin_number) ||
        b.prefix.toUpperCase() === currentCode.toUpperCase()
      );
    });
    if (activeBin && !activeBin.is_closed) {
      await onUpdateLocation({
        ...activeBin,
        is_closed: true,
        updated_at: now,
      });
    }
    const nextStream = advanceChaosStreamPosition(stream, mode, now);
    try {
      await onSaveChaosStream(nextStream);
      const nextBox = getStreamBoxLabel(nextStream);
      const nextCode = formatChaosCode(
        nextStream.prefix,
        nextBox,
        nextStream.current_bin_number,
        nextStream.bin_padding,
      );
      pushToast({
        tone: 'success',
        title: mode === 'new_box' ? `Started Box ${nextBox}` : 'Opened next bin',
        description: `${nextStream.prefix} active slot is now ${nextCode}.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Could not advance box prefix',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  };

  const handleDeleteStream = async (stream: ChaosStream) => {
    if (!onDeleteChaosStream || deletingStreamId) return;
    setDeletingStreamId(stream.id);
    try {
      await onDeleteChaosStream(stream.id);
      setPendingDeleteStreamId(null);
      pushToast({
        tone: 'info',
        title: `Removed ${stream.prefix} stream`,
        description: 'Existing bin locations were preserved.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: `Could not remove ${stream.prefix} stream`,
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setDeletingStreamId(null);
    }
  };

  const columns: DataTableColumn<StorageLocation>[] = [
    {
      id: 'name',
      header: 'Box / Binder',
      accessor: (loc) => `${loc.name} ${loc.zone} ${loc.prefix}`,
      sortValue: (loc) => displayLocationName(loc),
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
            <div className="text-sm font-semibold text-slate-900">{displayLocationName(loc)}</div>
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
        const st = getLocationStatus(loc, workspace.inventoryItems);
        return `${st.used}/${st.capacity} ${st.label}`;
      },
      sortValue: (loc) => loc.last_sequence_num / Math.max(1, loc.max_capacity),
      sortType: 'number',
      render: (loc) => {
        const st = getLocationStatus(loc, workspace.inventoryItems);
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openEditDrawer(loc);
            }}
            title="Click to edit card limit"
            className="group inline-flex flex-col items-start gap-1.5 rounded-lg px-2 py-1.5 -ml-2 text-left hover:bg-slate-100/80 transition-colors min-w-[132px]"
          >
          <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
              {loc.is_closed ? (
                <span className="inline-flex items-center rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-slate-600">
                  Closed
                </span>
              ) : (
                <span
                  className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-semibold leading-none ${statusTextClasses(
                    st.status,
                  )}`}
                >
                  {st.label}
                </span>
              )}
              <span className="tabular-nums text-xs font-semibold text-slate-900 group-hover:text-emerald-700 transition-colors">
                {st.used.toLocaleString('en-US')} / {st.capacity.toLocaleString('en-US')} ({st.percent}%)
              </span>
            </div>
            <div className="h-1.5 w-28 rounded-full bg-slate-100 overflow-hidden">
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
        if (nextSlot.isOverflow) {
          return (
            <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono-tabular text-xs font-semibold text-amber-800 whitespace-nowrap">
              {nextSlot.label}
            </span>
          );
        }
        return (
          <span className="font-mono-tabular text-xs font-semibold text-emerald-700 whitespace-nowrap">
            {nextSlot.label}
          </span>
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
          <div
            className="inline-flex items-center justify-end gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={isAllocating}
              onClick={() => void handleReserveNextSlot(loc)}
              title="Reserve the next open slot in this box"
              className="inline-flex min-h-[44px] md:min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <MapPin className="h-3.5 w-3.5 text-blue-600 shrink-0" />
              <span>{isAllocating ? 'Reserving...' : 'Next Slot'}</span>
            </button>
            {renderActionMenuButton(loc)}
          </div>
        );
      },
    },
  ];

  const renderMobileLocationCard = (loc: StorageLocation) => {
    const st = getLocationStatus(loc, workspace.inventoryItems);
    const nextSlot = getNextOpenSlotDisplay(loc);
    const isAllocating = allocatingId === loc.id;

    return (
      <div className="space-y-3 p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900">{displayLocationName(loc)}</div>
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
          onClick={(e) => {
            e.stopPropagation();
            openEditDrawer(loc);
          }}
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
        <div
          className="flex flex-wrap items-center gap-2 pt-1"
          onClick={(e) => e.stopPropagation()}
        >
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
          {renderActionMenuButton(loc)}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <PageHeaderCard className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">Locations &amp; Storage</h2>
          <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">
            Organize where your cards live, set how many cards fit in each box, and click any bin row to view its cards.
          </p>
        </div>
        {onSaveChaosStream && (
          <button
            type="button"
            onClick={() => {
              setEditingStream(null);
              setStreamModalOpen(true);
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap sm:min-h-[38px]"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>New Box Prefix</span>
          </button>
        )}
      </PageHeaderCard>
      {actionMenu && actionMenuLocation &&
        createPortal(
          <div
            data-location-actions-menu
            role="menu"
            aria-label={`Actions for ${actionMenuLocation.name}`}
            style={{top: actionMenu.top, right: actionMenu.right}}
            className="fixed z-50 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-xl animate-modal-in"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setActionMenu(null);
                openEditDrawer(actionMenuLocation);
              }}
              className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Pencil className="h-3.5 w-3.5 text-slate-500" />
              Edit Limit
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setActionMenu(null);
                openPrintLabelsForLocation(actionMenuLocation);
              }}
              className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5 text-slate-500" />
              Print Label
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setActionMenu(null);
                setDeletingLocation(actionMenuLocation);
              }}
              className="flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-red-700 hover:bg-red-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Box
            </button>
          </div>,
          document.body,
        )}
      {/* Clickable 4-Stat Summary Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-3.5">
        <button
          type="button"
          onClick={() => setSummaryFilter('all')}
          className="text-left rounded-2xl border border-slate-200/80 bg-white p-2.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] hover:border-slate-300 hover:shadow-md motion-safe:transition-all lg:min-h-[72px] lg:px-4 lg:py-3"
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

        <div className="rounded-2xl border border-slate-200/80 bg-white p-2.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] lg:min-h-[72px] lg:px-4 lg:py-3">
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
          className={`text-left rounded-2xl border bg-white p-2.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] hover:shadow-md motion-safe:transition-all lg:min-h-[72px] lg:px-4 lg:py-3 ${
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

        <div
          className={`flex flex-col justify-between rounded-2xl border bg-white p-2.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] lg:min-h-[72px] lg:px-4 lg:py-3 ${
            unassignedItems.length > 0
              ? 'border-amber-200 bg-amber-50/25'
              : 'border-slate-200/80'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Unassigned Cards</span>
            {unassignedItems.length > 0 && (
              <span className="tabular-nums text-[11px] font-medium text-amber-800">
                {unassignedCopies.toLocaleString('en-US')} copies
              </span>
            )}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span
              className={`tabular-nums text-2xl font-bold ${
                unassignedItems.length > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {unassignedItems.length.toLocaleString('en-US')}
            </span>
            {unassignedItems.length > 0 ? (
              <button
                type="button"
                disabled={autoAssigning || !onAutoAssignUnassigned}
                onClick={() => void handleAutoAssign()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Sparkles className="h-3 w-3 shrink-0" />
                <span>{autoAssigning ? 'Assigning...' : 'Auto-Assign by Chaos Rules'}</span>
              </button>
            ) : (
              <span className="text-xs font-medium text-emerald-700">
                All cards assigned
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Top Section — Chaos Box Prefixes (Streams) */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Chaos Box Prefixes (Streams)</h2>
            <p className="text-xs text-slate-500">
              Auto-assign incoming cards to <span className="font-mono-tabular font-semibold">[PREFIX]-[BOX#]-[BIN#]</span> dividers with automatic bin &amp; box rollover.
            </p>
          </div>
        </div>

        {chaosStreams.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-5 text-center text-xs text-slate-500">
            No chaos box prefixes configured yet. Click <strong>New Box Prefix</strong> to create a stream like{' '}
            <span className="font-mono-tabular font-semibold text-slate-700">MTG-63-0031</span>.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {chaosStreams.map((stream) => {
              const streamBox = getStreamBoxLabel(stream);
              const activeCode = formatChaosCode(
                stream.prefix,
                streamBox,
                stream.current_bin_number,
                stream.bin_padding,
              );
              const activeBin = workspace.storageLocations.find((b) => {
                const bBox = b.box_label ?? (b.box_number != null ? String(b.box_number) : null);
                return (
                  (b.stream_id === stream.id &&
                    bBox?.toUpperCase() === streamBox.toUpperCase() &&
                    b.bin_number === stream.current_bin_number) ||
                  b.prefix.toUpperCase() === activeCode.toUpperCase()
                );
              });
              const used = activeBin
                ? Math.max(0, activeBin.last_sequence_num ?? activeBin.current_slot_count ?? 0)
                : 0;
              const cap = Math.max(1, stream.max_cards_per_bin);
              const pct = Math.min(100, Math.round((used / cap) * 100));
              const boxBins = workspace.storageLocations.filter((b) => {
                const bBox = b.box_label ?? (b.box_number != null ? String(b.box_number) : null);
                return (
                  (b.stream_id === stream.id &&
                    bBox?.toUpperCase() === streamBox.toUpperCase()) ||
                  b.prefix
                    .toUpperCase()
                    .startsWith(`${stream.prefix.toUpperCase()}-${streamBox.toUpperCase()}-`)
                );
              });
              const boxUsed = boxBins.reduce(
                (sum, b) =>
                  sum + Math.max(0, b.last_sequence_num ?? b.current_slot_count ?? 0),
                0,
              );
              const maxBinsPerBox = stream.max_bins_per_box;
              const boxCapacity = maxBinsPerBox != null ? maxBinsPerBox * cap : null;
              const autoRolloverOn =
                stream.auto_rollover_box ?? stream.max_bins_per_box != null;
              const rules = stream.routing_rules ?? {};
              return (
                <div
                  key={stream.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/40 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900 truncate">
                          {formatStreamTitle(stream.name)}
                        </span>
                        <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono-tabular text-xs font-semibold text-emerald-800">
                          Active: {activeCode}
                        </span>
                        {autoRolloverOn && (
                          <span className="inline-flex items-center rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                            Auto-rollover ON
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {[
                          rules.games && rules.games.length > 0
                            ? rules.games.join(' · ')
                            : 'All Games',
                          ...(rules.isDefault ? ['Default'] : []),
                        ].join(' · ')}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {rules.minMarket != null && (
                          <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            ${rules.minMarket}+
                          </span>
                        )}
                        {rules.maxMarket != null && (
                          <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            ≤ ${rules.maxMarket}
                          </span>
                        )}
                        {rules.isGraded && (
                          <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                            Graded Only
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingStream(stream);
                          setStreamModalOpen(true);
                        }}
                        aria-label={`Edit ${stream.prefix} stream`}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-800 sm:min-h-[32px] sm:min-w-[32px]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      {pendingDeleteStreamId === stream.id ? (
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2 py-1">
                          <span className="text-[11px] font-medium text-red-800">Delete?</span>
                          <button
                            type="button"
                            disabled={deletingStreamId === stream.id}
                            onClick={() => setPendingDeleteStreamId(null)}
                            className="min-h-[44px] rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[30px]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={deletingStreamId === stream.id}
                            onClick={() => void handleDeleteStream(stream)}
                            className="min-h-[44px] rounded-md bg-red-600 px-2.5 text-[11px] font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[30px]"
                          >
                            {deletingStreamId === stream.id ? 'Deleting...' : 'Confirm'}
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={deletingStreamId !== null}
                          onClick={() => setPendingDeleteStreamId(stream.id)}
                          aria-label={`Delete ${stream.prefix} stream`}
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[32px] sm:min-w-[32px]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-600">Current Bin</span>
                      <span className="font-mono-tabular font-semibold text-slate-900">
                        {used} / {cap} cards
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200/80 overflow-hidden">
                      <div
                        className={`h-full transition-all ${pct >= 90 ? 'bg-amber-500' : 'bg-emerald-600'}`}
                        style={{width: `${pct}%`}}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-600 pt-0.5 tabular-nums">
                      <span className="font-medium">Current Box ({streamBox})</span>
                      <span className="font-mono-tabular font-semibold text-slate-800">
                        Bin {stream.current_bin_number}
                        {maxBinsPerBox != null ? ` / ${maxBinsPerBox}` : ''} ·{' '}
                        {boxUsed.toLocaleString('en-US')}
                        {boxCapacity != null
                          ? ` / ${boxCapacity.toLocaleString('en-US')} cards`
                          : ' cards'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void handleAdvanceStream(stream, 'next_bin')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <SkipForward className="h-3.5 w-3.5 text-emerald-700" />
                      <span>Next Bin</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAdvanceStream(stream, 'new_box')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Box className="h-3.5 w-3.5 text-slate-600" />
                      <span>New Box</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openPrintLabelsForStream(stream)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Printer className="h-3.5 w-3.5 text-slate-600" />
                      <span>Print Divider Labels</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Storage Table (Active & Historical Bins) */}
      {(() => {
        const statusFilterPills = (
          <div
            role="group"
            aria-label="Filter bins by status"
            className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5"
          >
            {(
              [
                {id: 'all', label: 'All'},
                {id: 'open', label: 'Open'},
                {id: 'full', label: 'Full'},
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSummaryFilter(opt.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  summaryFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        );

        const groupByBoxButton = (
          <button
            type="button"
            aria-pressed={groupByBox}
            onClick={() => setGroupByBox((prev) => !prev)}
            className={`inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              groupByBox
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Layers className="h-3.5 w-3.5 shrink-0" />
            <span>Group by Box</span>
          </button>
        );

        const searchExtraControls = (
          <div className="flex flex-wrap items-center gap-2">
            {availablePrefixes.length > 0 && (
              <select
                aria-label="Filter bins by prefix"
                value={prefixFilter}
                onChange={(e) => setPrefixFilter(e.target.value)}
                className="min-h-[44px] md:min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="all">All Prefixes</option>
                {availablePrefixes.map((p) => (
                  <option key={p} value={p}>
                    Prefix: {p}
                  </option>
                ))}
              </select>
            )}
            {availableBoxes.length > 0 && (
              <select
                aria-label="Filter bins by box number"
                value={boxFilter}
                onChange={(e) => setBoxFilter(e.target.value)}
                className="min-h-[44px] md:min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="all">All Boxes</option>
                {availableBoxes.map((b) => (
                  <option key={b} value={String(b)}>
                    Box #{b}
                  </option>
                ))}
              </select>
            )}
          </div>
        );

        const toolbarControls = (
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            {statusFilterPills}
            {groupByBoxButton}
            {onOpenLocationTransfer && (
              <button
                type="button"
                onClick={onOpenLocationTransfer}
                title="Move cards between boxes, binders, or Chaos Box streams"
                className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors whitespace-nowrap"
              >
                <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" />
                <span>Transfer Inventory</span>
              </button>
            )}
            <button
              type="button"
              onClick={openCreateDrawer}
              className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>New Manual Box</span>
            </button>
          </div>
        );

        if (groupByBox) {
          return (
            <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] overflow-hidden">
              <div className="border-b border-slate-200/80 px-5 py-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Active &amp; Historical Bins
                    </h2>
                    <p className="text-xs text-slate-500">
                      Grouped by box. Expand any box to inspect its dividers, or click a bin row to view cards.
                    </p>
                  </div>
                  {toolbarControls}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:max-w-sm">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      value={groupSearch}
                      onChange={(e) => setGroupSearch(e.target.value)}
                      placeholder="Search boxes..."
                      className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  {searchExtraControls}
                </div>
              </div>

              {boxGroups.length === 0 ? (
                <div className="px-6 py-10 text-center text-xs text-slate-500">
                  No boxes match the current filters.
                </div>
              ) : (
                <div className="divide-y divide-slate-200/80">
                  {boxGroups.map((group) => {
                    const isExpanded = Boolean(expandedBoxes[group.key]);
                    const binCountLabel =
                      group.maxBinsPerBox != null
                        ? `${group.bins.length}/${group.maxBinsPerBox} bins`
                        : `${group.bins.length} ${group.bins.length === 1 ? 'bin' : 'bins'}`;
                    return (
                      <div key={group.key}>
                        <div
                          role="button"
                          tabIndex={0}
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedBoxes((prev) => ({
                              ...prev,
                              [group.key]: !prev[group.key],
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setExpandedBoxes((prev) => ({
                                ...prev,
                                [group.key]: !prev[group.key],
                              }));
                            }
                          }}
                          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/80 cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
                            ) : (
                              <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />
                            )}
                            <span className="font-mono-tabular text-sm font-bold text-slate-900">
                              {group.title}
                            </span>
                            {group.streamName && (
                              <span className="text-xs font-medium text-slate-500 truncate">
                                {group.streamName}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="tabular-nums text-xs font-semibold text-slate-700">
                              {binCountLabel} · {group.totalCards.toLocaleString('en-US')} cards
                            </span>
                            <span
                              className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                group.isFull
                                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              }`}
                            >
                              {group.isFull ? 'Full' : 'Open'}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openPrintLabelsForBoxGroup(group);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Printer className="h-3.5 w-3.5 text-slate-500" />
                              <span>Print Labels</span>
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="border-t border-slate-100 bg-slate-50/40 divide-y divide-slate-100">
                            {group.bins.map((loc) => {
                              const st = getLocationStatus(loc, workspace.inventoryItems);
                              const nextSlot = getNextOpenSlotDisplay(loc);
                              return (
                                <div
                                  key={loc.id}
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => setViewingLocation(loc)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      setViewingLocation(loc);
                                    }
                                  }}
                                  className="flex flex-wrap items-center justify-between gap-3 pl-11 pr-5 py-2.5 hover:bg-white cursor-pointer transition-colors"
                                >
                                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                                    <span className="font-mono-tabular text-xs font-bold text-slate-900">
                                      {loc.prefix}
                                    </span>
                                    <span className="text-xs text-slate-600 truncate">
                                      {loc.name}
                                    </span>
                                    <span
                                      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                        loc.is_closed
                                          ? 'border-slate-200 bg-slate-100 text-slate-600'
                                          : statusTextClasses(st.status)
                                      }`}
                                    >
                                      {loc.is_closed ? 'Closed' : st.label}
                                    </span>
                                    <span className="tabular-nums text-xs text-slate-600">
                                      {st.used.toLocaleString('en-US')} /{' '}
                                      {st.capacity.toLocaleString('en-US')}
                                    </span>
                                    <span className="font-mono-tabular text-[11px] font-semibold text-emerald-700">
                                      {nextSlot.label}
                                    </span>
                                  </div>
                                  <div
                                    className="flex items-center gap-1"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => setViewingLocation(loc)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100/80"
                                    >
                                      <Eye className="h-3 w-3" />
                                      <span>View Cards</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openPrintLabelsForLocation(loc)}
                                      aria-label={`Print divider label for ${loc.prefix}`}
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                                    >
                                      <Printer className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditDrawer(loc)}
                                      aria-label={`Edit ${loc.name}`}
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        }

        return (
          <DataTable
            title="Active & Historical Bins"
            subtitle="Each row is a box, binder, or divider slot. Open a row to view its cards."
            rows={filteredLocations}
            columns={columns}
            getRowId={(loc) => loc.id}
            onRowClick={(loc) => setViewingLocation(loc)}
            searchPlaceholder="Search boxes..."
            initialSort={{columnId: 'prefix', direction: 'asc'}}
            defaultDensity="comfortable"
            defaultPageSize={25}
            hidePagination={filteredLocations.length <= 25}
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
            hasExternalFilter={summaryFilter !== 'all' || prefixFilter !== 'all' || boxFilter !== 'all'}
            onClearExternalFilters={() => {
              setSummaryFilter('all');
              setPrefixFilter('all');
              setBoxFilter('all');
            }}
            emptyAction={
              workspace.storageLocations.length === 0 ? (
                <button
                  type="button"
                  onClick={openCreateDrawer}
                  className="inline-flex min-h-[44px] md:min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  <span>New Manual Box</span>
                </button>
              ) : undefined
            }
            toolbarRight={toolbarControls}
            toolbarSearchExtra={searchExtraControls}
          />
        );
      })()}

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

      {/* New / Edit Chaos Box Prefix Modal */}
      <ChaosStreamModal
        open={streamModalOpen}
        editingStream={editingStream}
        existingStreams={chaosStreams}
        onClose={() => {
          setStreamModalOpen(false);
          setEditingStream(null);
        }}
        onSave={handleSaveChaosStreamPayload}
      />

      {/* 1-Click Divider Label Printer Modal */}
      <DividerLabelPrintModal
        open={labelPrintPreset !== null}
        preset={labelPrintPreset}
        onClose={() => setLabelPrintPreset(null)}
      />
    </div>
  );
}

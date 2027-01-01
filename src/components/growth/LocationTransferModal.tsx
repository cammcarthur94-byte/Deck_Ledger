import {ArrowRightLeft, CheckCircle2, Download, Printer, Search} from 'lucide-react';
import {useMemo, useState} from 'react';
import {Badge} from '@/src/components/ui/Badge';
import {Button} from '@/src/components/ui/Button';
import {Checkbox} from '@/src/components/ui/BooleanControls';
import {Field, Input, Select} from '@/src/components/ui/FormControls';
import {Modal} from '@/src/components/ui/Modal';
import {
  buildTransferManifestCsv,
  triggerTextDownload,
  type TransferManifest,
} from '@/src/lib/catalog/intelligence';
import {getLocationStatus} from '@/src/lib/locations/helpers';
import {
  formatChaosCode,
  getStreamBoxLabel,
} from '@/src/lib/locations/chaosAllocator';
import type {TenantWorkspace} from '@/src/types/domain';

interface LocationTransferModalProps {
  open: boolean;
  workspace: TenantWorkspace;
  onClose: () => void;
  onExecuteTransfer: (payload: {
    label: string;
    fromLocationId: string;
    toLocationId: string;
    itemIds: string[];
  }) => Promise<TransferManifest>;
}

export function LocationTransferModal({
  open,
  workspace,
  onClose,
  onExecuteTransfer,
}: LocationTransferModalProps) {
  const locations = workspace.storageLocations;
  const activeStreams = useMemo(
    () => (workspace.chaosStreams ?? []).filter((s) => s.is_active),
    [workspace.chaosStreams],
  );
  const [fromLocationId, setFromLocationId] = useState(locations[0]?.id ?? 'unassigned');
  const [toLocationId, setToLocationId] = useState(
    locations[1]?.id ?? (activeStreams.length > 0 ? 'chaos:auto' : 'unassigned'),
  );
  const [transferLabel, setTransferLabel] = useState('Weekend Card Show Binder Kit');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completedManifest, setCompletedManifest] = useState<TransferManifest | null>(null);

  const sourceItems = useMemo(
    () =>
      workspace.inventoryItems.filter(
        (item) =>
          item.quantity > 0 &&
          (fromLocationId === 'unassigned'
            ? !item.location_id
            : item.location_id === fromLocationId),
      ),
    [workspace.inventoryItems, fromLocationId],
  );

  const filteredSourceItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return sourceItems;
    }
    return sourceItems.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.set_name.toLowerCase().includes(q) ||
        (item.location_slot ?? '').toLowerCase().includes(q) ||
        (item.internal_sku ?? '').toLowerCase().includes(q),
    );
  }, [sourceItems, searchQuery]);

  const destinationLabel = useMemo(() => {
    if (toLocationId === 'unassigned') {
      return 'Unassigned Cards';
    }
    if (toLocationId === 'chaos:auto') {
      return 'Auto-Assign by Chaos Rules';
    }
    if (toLocationId.startsWith('chaos:')) {
      const stream = activeStreams.find((s) => `chaos:${s.id}` === toLocationId);
      return stream ? `${stream.prefix} — ${stream.name}` : 'Chaos Stream';
    }
    const loc = locations.find((l) => l.id === toLocationId);
    return loc ? loc.name : 'Selected box';
  }, [activeStreams, locations, toLocationId]);

  if (!open) {
    return null;
  }

  const handleRunTransfer = async () => {
    setError(null);
    if (!toLocationId || toLocationId === fromLocationId) {
      setError('Choose a destination storage location different from the source.');
      return;
    }
    if (selectedIds.length === 0) {
      setError('Select at least one card to include on the transfer manifest.');
      return;
    }
    setSubmitting(true);
    try {
      const manifest = await onExecuteTransfer({
        label: transferLabel.trim() || 'Location Transfer',
        fromLocationId,
        toLocationId,
        itemIds: selectedIds,
      });
      setCompletedManifest(manifest);
      setSelectedIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfer failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    setCompletedManifest(null);
    onClose();
  };

  return (
    <Modal
      onClose={handleClose}
      ariaLabel="Multi-Location Transfer Manifest"
      title={
        <span className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200/80 bg-emerald-50 text-emerald-600">
            <ArrowRightLeft className="h-5 w-5" />
          </span>
          <span>Multi-Location &amp; Event Kit Transfer</span>
        </span>
      }
      subtitle="Move cards between boxes, binders, or unassigned inventory with automatic slot tracking."
      closeButtonLabel="Close transfer modal"
      maxWidth="max-w-3xl"
      mobileSheet
      bodyClassName="space-y-4 px-6 py-5"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          {completedManifest ? (
            <>
              <span className="text-xs text-slate-500 tabular-nums">
                {completedManifest.items.length}{' '}
                {completedManifest.items.length === 1 ? 'card' : 'cards'} transferred
              </span>
              <Button onClick={handleClose}>Done</Button>
            </>
          ) : (
            <>
              <span className="text-xs text-slate-500 tabular-nums">
                {selectedIds.length > 0 ? (
                  <>
                    <strong className="font-semibold text-slate-700">{selectedIds.length}</strong>{' '}
                    {selectedIds.length === 1 ? 'card' : 'cards'} →{' '}
                    <strong className="font-semibold text-slate-700">{destinationLabel}</strong>
                  </>
                ) : (
                  'Select cards to transfer'
                )}
              </span>
              <div className="flex items-center gap-2.5">
                <Button variant="secondary" onClick={handleClose}>
                  Cancel
                </Button>
                <Button
                  disabled={submitting || selectedIds.length === 0}
                  loading={submitting}
                  onClick={() => void handleRunTransfer()}
                  icon={<ArrowRightLeft className="h-4 w-4 shrink-0" />}
                >
                  {submitting
                    ? 'Transferring...'
                    : toLocationId === 'unassigned'
                      ? `Unassign ${selectedIds.length} ${selectedIds.length === 1 ? 'Card' : 'Cards'}`
                      : `Transfer ${selectedIds.length} ${selectedIds.length === 1 ? 'Card' : 'Cards'} & Build Manifest`}
                </Button>
              </div>
            </>
          )}
        </div>
      }
    >
          {completedManifest ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3.5">
                <div className="flex items-center gap-2.5 text-sm text-emerald-950">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                  <div>
                    <div className="font-semibold">
                      Manifest <span className="tabular-nums">{completedManifest.id}</span> Completed
                    </div>
                    <div className="text-xs text-emerald-800">
                      Transferred{' '}
                      <span className="font-semibold tabular-nums">
                        {completedManifest.items.length}
                      </span>{' '}
                      {completedManifest.items.length === 1 ? 'card' : 'cards'} from{' '}
                      <strong>{completedManifest.fromLocationName}</strong> to{' '}
                      <strong>{completedManifest.toLocationName}</strong>.
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="compact"
                    onClick={() =>
                      triggerTextDownload(
                        `transfer-manifest-${completedManifest.id}.csv`,
                        buildTransferManifestCsv(completedManifest),
                        'text/csv;charset=utf-8;',
                      )
                    }
                    icon={<Download className="h-3.5 w-3.5" />}
                  >
                    Download CSV
                  </Button>
                  <Button
                    size="compact"
                    onClick={() => window.print()}
                    icon={<Printer className="h-3.5 w-3.5" />}
                  >
                    Print Manifest
                  </Button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 whitespace-nowrap">Card</th>
                      <th className="px-4 py-2.5 whitespace-nowrap">From Slot</th>
                      <th className="px-4 py-2.5 whitespace-nowrap">New Slot</th>
                      <th className="px-4 py-2.5 text-right whitespace-nowrap">Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {completedManifest.items.map((row) => (
                      <tr key={row.inventoryItemId}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900">{row.title}</div>
                          <div className="text-xs text-slate-500">
                            {row.setName} · {row.condition} ·{' '}
                            <span className="tabular-nums">{row.sku}</span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-xs text-slate-600 whitespace-nowrap">
                          {row.fromSlot || 'Unassigned'}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-xs font-semibold text-emerald-700 whitespace-nowrap">
                          {row.toSlot}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-xs text-slate-800">
                          {row.quantity}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
                <Field label="Transfer Label" htmlFor="transfer-label-input">
                  <Input
                    id="transfer-label-input"
                    type="text"
                    value={transferLabel}
                    onChange={(e) => setTransferLabel(e.target.value)}
                    placeholder="e.g., Saturday Show Binder"
                    className="mt-1.5"
                  />
                </Field>
                <Field label="From Location" htmlFor="transfer-from-select">
                  <Select
                    id="transfer-from-select"
                    value={fromLocationId}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      setFromLocationId(nextFrom);
                      setSelectedIds([]);
                      setSearchQuery('');
                    }}
                    className="mt-1.5"
                  >
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.prefix})
                      </option>
                    ))}
                    <option value="unassigned">Unassigned Cards</option>
                  </Select>
                </Field>
                <Field label="Destination Location" htmlFor="transfer-to-select">
                  <Select
                    id="transfer-to-select"
                    value={toLocationId}
                    onChange={(e) => setToLocationId(e.target.value)}
                    className="mt-1.5"
                  >
                    {activeStreams.length > 0 && (
                      <optgroup label="Chaos Inventory Streams">
                        <option value="chaos:auto">Auto-Assign by Chaos Rules</option>
                        {activeStreams.map((stream) => (
                          <option key={stream.id} value={`chaos:${stream.id}`}>
                            {stream.prefix} — {stream.name} (Active:{' '}
                            {formatChaosCode(
                              stream.prefix,
                              getStreamBoxLabel(stream),
                              stream.current_bin_number,
                              stream.bin_padding,
                            )}
                            )
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="Storage Boxes &amp; Bins">
                      {locations.map((loc) => {
                        const st = getLocationStatus(loc);
                        return (
                          <option key={loc.id} value={loc.id}>
                            {loc.name} ({loc.prefix}) —{' '}
                            {st.openSlots > 0 ? `${st.openSlots} open` : 'Full'}
                          </option>
                        );
                      })}
                      <option value="unassigned">Unassigned Cards (No box)</option>
                    </optgroup>
                  </Select>
                </Field>
              </div>

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 tabular-nums">
                    Cards in Source Location ({selectedIds.length} of {sourceItems.length} selected)
                  </span>
                  <div className="flex items-center gap-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedIds(filteredSourceItems.map((i) => i.id))}
                      className="font-semibold text-emerald-600 hover:text-emerald-700 hover:underline"
                    >
                      {searchQuery.trim() ? `Select Matching (${filteredSourceItems.length})` : 'Select All'}
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="font-semibold text-slate-500 hover:text-slate-700 hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {sourceItems.length > 0 && (
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter cards by name, set, or slot (e.g., A-026)..."
                      className="bg-slate-50/60 pl-9 focus:bg-white"
                    />
                  </div>
                )}

                {filteredSourceItems.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-6 text-center text-sm text-slate-500">
                    {sourceItems.length === 0
                      ? 'No in-stock cards currently stored in this location. Choose another source location above.'
                      : 'No cards match your search filter.'}
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                    {filteredSourceItems.map((item) => {
                      const checked = selectedIds.includes(item.id);
                      return (
                        <label
                          key={item.id}
                          className={`flex items-center justify-between gap-3 px-4 py-2.5 text-sm cursor-pointer transition-colors ${
                            checked ? 'bg-emerald-50/40 hover:bg-emerald-50/60' : 'hover:bg-slate-50'
                          }`}
                        >
                          <span className="flex items-center gap-3 min-w-0">
                            <Checkbox
                              checked={checked}
                              onChange={(e) =>
                                setSelectedIds((prev) =>
                                  e.target.checked
                                    ? [...prev, item.id]
                                    : prev.filter((id) => id !== item.id),
                                )
                              }
                            />
                            <span className="min-w-0">
                              <span className="block truncate font-medium text-slate-900">
                                {item.title}
                              </span>
                              <span className="block truncate text-xs text-slate-500 tabular-nums">
                                {item.set_name} · {item.condition} · Qty {item.quantity}
                              </span>
                            </span>
                          </span>
                          <Badge variant="neutral" className="tabular-nums font-medium">
                            {item.location_slot || 'Unassigned'}
                          </Badge>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {error && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
                  {error}
                </div>
              )}
            </>
          )}
    </Modal>
  );
}

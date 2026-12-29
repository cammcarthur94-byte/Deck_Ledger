import {ArrowRightLeft, CheckCircle2, Download, Printer, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import {
  buildTransferManifestCsv,
  triggerTextDownload,
  type TransferManifest,
} from '@/src/lib/catalog/intelligence';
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
  const [fromLocationId, setFromLocationId] = useState(locations[0]?.id ?? '');
  const [toLocationId, setToLocationId] = useState(locations[1]?.id ?? '');
  const [transferLabel, setTransferLabel] = useState('Weekend Card Show Binder Kit');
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

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setCompletedManifest(null);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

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

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Multi-Location Transfer Manifest"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setCompletedManifest(null);
          onClose();
        }
      }}
    >
      <div className="animate-modal-in w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <ArrowRightLeft className="h-5 w-5 text-blue-600 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Multi-Location &amp; Event Kit Transfer
              </h2>
              <p className="text-xs text-slate-500">
                Move cards between stockrooms, branches, or weekend show binders with automatic destination slot allocation.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setCompletedManifest(null);
              onClose();
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close transfer modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {completedManifest ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                <div className="flex items-center gap-2.5 text-sm text-emerald-900">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                  <div>
                    <div className="font-semibold">
                      Manifest {completedManifest.id} Completed
                    </div>
                    <div className="text-xs text-emerald-800">
                      Transferred {completedManifest.items.length}{' '}
                      {completedManifest.items.length === 1 ? 'card' : 'cards'} from{' '}
                      {completedManifest.fromLocationName} to {completedManifest.toLocationName}.
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      triggerTextDownload(
                        `transfer-manifest-${completedManifest.id}.csv`,
                        buildTransferManifestCsv(completedManifest),
                        'text/csv;charset=utf-8;',
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>Print Manifest</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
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
                            <span className="font-mono-tabular">{row.sku}</span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono-tabular text-xs text-slate-600 whitespace-nowrap">
                          {row.fromSlot || 'Unassigned'}
                        </td>
                        <td className="px-4 py-2.5 font-mono-tabular text-xs font-semibold text-blue-700 whitespace-nowrap">
                          {row.toSlot}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-tabular text-xs text-slate-800">
                          {row.quantity}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setCompletedManifest(null);
                    onClose();
                  }}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Transfer Label
                  </label>
                  <input
                    type="text"
                    value={transferLabel}
                    onChange={(e) => setTransferLabel(e.target.value)}
                    placeholder="e.g., Saturday Show Binder"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    From Location
                  </label>
                  <select
                    value={fromLocationId}
                    onChange={(e) => {
                      setFromLocationId(e.target.value);
                      setSelectedIds([]);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.prefix})
                      </option>
                    ))}
                    <option value="unassigned">Unassigned Cards</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Destination Location
                  </label>
                  <select
                    value={toLocationId}
                    onChange={(e) => setToLocationId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.prefix})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Cards in Source Location ({selectedIds.length} of {sourceItems.length} selected)
                  </span>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedIds(sourceItems.map((i) => i.id))}
                      className="font-semibold text-blue-600 hover:underline"
                    >
                      Select All
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="font-semibold text-slate-600 hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {sourceItems.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
                    No in-stock cards currently stored in this location. Choose another source location above.
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {sourceItems.map((item) => {
                      const checked = selectedIds.includes(item.id);
                      return (
                        <label
                          key={item.id}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm hover:bg-slate-50 cursor-pointer"
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedIds((prev) =>
                                  e.target.checked
                                    ? [...prev, item.id]
                                    : prev.filter((id) => id !== item.id),
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-blue-600"
                            />
                            <span className="min-w-0">
                              <span className="font-medium text-slate-900">{item.title}</span>
                              <span className="ml-2 text-xs text-slate-500">
                                {item.set_name} · {item.condition} · Qty {item.quantity}
                              </span>
                            </span>
                          </span>
                          <span className="font-mono-tabular text-xs text-slate-600 whitespace-nowrap">
                            {item.location_slot || 'Unassigned'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting || selectedIds.length === 0}
                  onClick={() => void handleRunTransfer()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" />
                  <span>
                    {submitting
                      ? 'Transferring...'
                      : `Transfer ${selectedIds.length} ${selectedIds.length === 1 ? 'Card' : 'Cards'} & Build Manifest`}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}

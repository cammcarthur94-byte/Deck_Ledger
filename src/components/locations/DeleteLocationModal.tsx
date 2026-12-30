import {AlertTriangle, ArrowRightLeft, Trash2, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import {
  getLocationActiveCardCount,
  getLocationStatus,
} from '@/src/lib/locations/helpers';
import type {InventoryItem, StorageLocation} from '@/src/types/domain';

interface DeleteLocationModalProps {
  location: StorageLocation | null;
  allLocations: StorageLocation[];
  inventoryItems: InventoryItem[];
  onClose: () => void;
  onConfirmDelete: (locationId: string, destinationLocationId: string | null) => Promise<void>;
}

export function DeleteLocationModal({
  location,
  allLocations,
  inventoryItems,
  onClose,
  onConfirmDelete,
}: DeleteLocationModalProps) {
  const [destinationId, setDestinationId] = useState<string>('');
  const [deleting, setDeleting] = useState(false);

  const otherLocations = useMemo(
    () => (location ? allLocations.filter((loc) => loc.id !== location.id) : []),
    [allLocations, location],
  );

  // Pick the best default destination (prefer an open box with available space)
  useEffect(() => {
    if (!location) {
      return;
    }
    setDeleting(false);
    const openFirst =
      otherLocations.find((loc) => loc.last_sequence_num < loc.max_capacity) ??
      otherLocations[0];
    setDestinationId(openFirst?.id ?? '');
  }, [location, otherLocations]);

  useEffect(() => {
    if (!location) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [location, deleting, onClose]);

  if (!location) {
    return null;
  }

  const activeAssignedCount = getLocationActiveCardCount(location.id, inventoryItems);
  const storedCount = Math.max(location.last_sequence_num, activeAssignedCount);
  const hasCards = storedCount > 0;
  const hasDestinationChoice = otherLocations.length > 0;
  const chosenDestination = otherLocations.find((l) => l.id === destinationId) ?? null;

  const handleConfirm = async () => {
    setDeleting(true);
    try {
      await onConfirmDelete(
        location.id,
        hasCards && hasDestinationChoice ? destinationId || null : null,
      );
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-location-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deleting) {
          onClose();
        }
      }}
    >
      <div className="animate-sheet-up sm:animate-modal-in w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden overscroll-contain-strict">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                hasCards
                  ? 'border-amber-200/80 bg-amber-50 text-amber-600'
                  : 'border-rose-200/80 bg-rose-50 text-rose-600'
              }`}
            >
              {hasCards ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <Trash2 className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="delete-location-title"
                className="text-base font-bold text-slate-900 leading-snug"
              >
                {hasCards
                  ? `Move cards before deleting ${location.name}?`
                  : `Delete ${location.name}?`}
              </h2>
              <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                {hasCards ? (
                  <>
                    <span className="font-semibold text-slate-900">{location.name}</span>{' '}
                    currently holds{' '}
                    <span className="font-semibold tabular-nums text-slate-900">
                      {storedCount.toLocaleString('en-US')}{' '}
                      {storedCount === 1 ? 'card' : 'cards'}
                    </span>
                    {activeAssignedCount > 0 && activeAssignedCount !== storedCount ? (
                      <span className="tabular-nums text-slate-500">
                        {' '}
                        ({activeAssignedCount.toLocaleString('en-US')} active inventory{' '}
                        {activeAssignedCount === 1 ? 'record' : 'records'})
                      </span>
                    ) : null}
                    .
                  </>
                ) : (
                  <>
                    This storage box is empty and has no cards stored in it. Removing it cannot be
                    undone.
                  </>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            aria-label="Close delete confirmation"
            className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          {hasCards && hasDestinationChoice && (
            <div className="space-y-2.5">
              <div>
                <label
                  htmlFor="reassign-box-select"
                  className="block text-sm font-semibold text-slate-900"
                >
                  Reassign cards to another box
                </label>
                <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">
                  Cards will automatically receive sequential open slots in the box you pick before{' '}
                  {location.name} is removed.
                </p>
              </div>
              <select
                id="reassign-box-select"
                value={destinationId}
                onChange={(e) => setDestinationId(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-base sm:text-sm font-medium text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none transition-colors"
              >
                {otherLocations.map((loc) => {
                  const st = getLocationStatus(loc);
                  return (
                    <option key={loc.id} value={loc.id}>
                      {loc.name} ({loc.prefix}) —{' '}
                      {st.openSlots > 0 ? `${st.openSlots} open` : 'Full (will roll over)'}
                    </option>
                  );
                })}
              </select>

              {chosenDestination && (
                <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-3 text-xs text-slate-600 leading-relaxed">
                  <ArrowRightLeft className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                  <span>
                    All active cards from{' '}
                    <strong className="font-semibold text-slate-800">{location.name}</strong> will
                    be moved into{' '}
                    <strong className="font-semibold text-slate-800">
                      {chosenDestination.name}
                    </strong>{' '}
                    with sequential{' '}
                    <span className="font-semibold tabular-nums text-slate-800">
                      {chosenDestination.prefix}
                    </span>{' '}
                    slot numbers.
                  </span>
                </div>
              )}
            </div>
          )}

          {hasCards && !hasDestinationChoice && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 leading-relaxed">
              You don&apos;t have another box to move these cards into yet. If you continue, those
              cards will stay in your inventory marked as unassigned until you place them in a new
              box.
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50/80 px-6 py-3.5 pb-safe">
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            className="min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting || (hasCards && hasDestinationChoice && !destinationId)}
            onClick={() => void handleConfirm()}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Trash2 className="h-4 w-4 shrink-0" />
            <span>
              {deleting
                ? 'Removing...'
                : hasCards && hasDestinationChoice
                  ? 'Move Cards & Delete'
                  : 'Delete Location'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}

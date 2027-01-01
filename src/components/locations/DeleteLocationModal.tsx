import {AlertTriangle, ArrowRightLeft, Trash2, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {Button} from '@/src/components/ui/Button';
import {Modal} from '@/src/components/ui/Modal';
import {Select} from '@/src/components/ui/FormControls';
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
  const [deleteError, setDeleteError] = useState<string | null>(null);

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
    setDeleteError(null);
    const openFirst =
      otherLocations.find((loc) => loc.last_sequence_num < loc.max_capacity) ??
      otherLocations[0];
    setDestinationId(openFirst?.id ?? '');
  }, [location, otherLocations]);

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
    setDeleteError(null);
    try {
      await onConfirmDelete(
        location.id,
        hasCards && hasDestinationChoice ? destinationId || null : null,
      );
      onClose();
    } catch (err) {
      setDeleteError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not delete this location. Cards were not moved. Please try again.',
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal
      onClose={() => {
        if (!deleting) onClose();
      }}
      ariaLabel={hasCards ? `Move cards before deleting ${location.name}?` : `Delete ${location.name}?`}
      maxWidth="max-w-lg"
      mobileSheet
      showCloseButton={false}
      headerContent={
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3.5">
            <div
              className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                hasCards
                  ? 'border-amber-200/80 bg-amber-50 text-amber-600'
                  : 'border-rose-200/80 bg-rose-50 text-rose-600'
              }`}
            >
              {hasCards ? <AlertTriangle className="h-5 w-5" /> : <Trash2 className="h-5 w-5" />}
            </div>
            <div className="min-w-0">
              <h2
                id="delete-location-title"
                className="text-base font-bold leading-snug text-slate-900"
              >
                {hasCards ? `Move cards before deleting ${location.name}?` : `Delete ${location.name}?`}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">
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
          <Button
            variant="ghost"
            size="icon"
            disabled={deleting}
            onClick={onClose}
            aria-label="Close delete confirmation"
            className="shrink-0"
            icon={<X className="h-5 w-5" />}
          />
        </div>
      }
      bodyClassName="space-y-4 px-6 py-5"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <Button variant="secondary" disabled={deleting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="dangerSolid"
            disabled={deleting || (hasCards && hasDestinationChoice && !destinationId)}
            loading={deleting}
            onClick={() => void handleConfirm()}
            icon={<Trash2 className="h-4 w-4 shrink-0" />}
          >
            {deleting
              ? 'Removing...'
              : hasCards && hasDestinationChoice
                ? 'Move Cards & Delete'
                : 'Delete Location'}
          </Button>
        </div>
      }
    >
      {deleteError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{deleteError}</span>
        </div>
      )}
      {hasCards && hasDestinationChoice && (
        <div className="space-y-2.5">
          <div>
            <label
              htmlFor="reassign-box-select"
              className="block text-sm font-semibold text-slate-900"
            >
              Reassign cards to another box
            </label>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
              Cards will automatically receive sequential open slots in the box you pick before{' '}
              {location.name} is removed.
            </p>
          </div>
          <Select
            id="reassign-box-select"
            value={destinationId}
            onChange={(e) => setDestinationId(e.target.value)}
            className="font-medium"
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
          </Select>

          {chosenDestination && (
            <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-3 text-xs leading-relaxed text-slate-600">
              <ArrowRightLeft className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                All active cards from{' '}
                <strong className="font-semibold text-slate-800">{location.name}</strong> will be
                moved into{' '}
                <strong className="font-semibold text-slate-800">{chosenDestination.name}</strong>{' '}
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
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs leading-relaxed text-amber-900">
          You don&apos;t have another box to move these cards into yet. If you continue, those cards
          will stay in your inventory marked as unassigned until you place them in a new box.
        </div>
      )}
    </Modal>
  );
}

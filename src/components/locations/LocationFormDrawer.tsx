import {AlertCircle, HelpCircle, Info, Layers, X} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {Button} from '@/src/components/ui/Button';
import {Input, Select} from '@/src/components/ui/FormControls';
import {WAREHOUSE_ZONES} from '@/src/lib/locations/chaosInventory';
import {
  buildSlotPreview,
  CAPACITY_PRESETS,
  getExistingRoomSuggestions,
  getLocationActiveCardCount,
  inferContainerTypeFromName,
  LOCATION_TYPE_OPTIONS,
  sanitizeSlotPrefix,
  validateLocationDraft,
  type LocationContainerType,
} from '@/src/lib/locations/helpers';
import type {InventoryItem, StorageLocation} from '@/src/types/domain';

const LEGACY_DIALOG_STACK: string[] = [];
let LEGACY_DIALOG_OVERFLOW: string | null = null;
let LEGACY_DIALOG_SEQ = 0;

function useLegacyDialog(
  open: boolean,
  dialogRef: {current: HTMLElement | null},
  onClose: () => void,
  canClose = true,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const canCloseRef = useRef(canClose);
  canCloseRef.current = canClose;
  const idRef = useRef('');
  if (!idRef.current) idRef.current = `legacy-dialog-${++LEGACY_DIALOG_SEQ}`;

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const previousFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const id = idRef.current;
    if (typeof document !== 'undefined') {
      if (LEGACY_DIALOG_STACK.length === 0) {
        LEGACY_DIALOG_OVERFLOW = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
      }
      LEGACY_DIALOG_STACK.push(id);
    }
    const getFocusable = () => {
      if (!dialog) return [] as HTMLElement[];
      return Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true');
    };
    const timer = window.setTimeout(() => {
      if (!dialog) return;
      const focusables = getFocusable();
      (focusables[0] ?? dialog).focus({preventScroll: true});
    }, 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (LEGACY_DIALOG_STACK[LEGACY_DIALOG_STACK.length - 1] !== id) return;
      if (event.key === 'Escape') {
        if (!canCloseRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusables = getFocusable();
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus({preventScroll: true});
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus({preventScroll: true});
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus({preventScroll: true});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      const index = LEGACY_DIALOG_STACK.lastIndexOf(id);
      if (index >= 0) LEGACY_DIALOG_STACK.splice(index, 1);
      if (LEGACY_DIALOG_STACK.length === 0 && typeof document !== 'undefined') {
        document.body.style.overflow = LEGACY_DIALOG_OVERFLOW ?? '';
        LEGACY_DIALOG_OVERFLOW = null;
      }
      previousFocus?.focus({preventScroll: true});
    };
  }, [open, dialogRef]);
}

export interface LocationSavePayload {
  name: string;
  prefix: string;
  zone: string;
  maxCapacity: number;
  nextPrefix: string | null;
  pickSequence?: number;
  slotCapacity?: number | null;
}

interface LocationFormDrawerProps {
  open: boolean;
  editingLocation: StorageLocation | null;
  existingLocations: StorageLocation[];
  inventoryItems: InventoryItem[];
  onClose: () => void;
  onSave: (payload: LocationSavePayload, editingLocation: StorageLocation | null) => Promise<void>;
}

const CUSTOM_ROLLOVER_VALUE = '__custom__';

function locationDraftSignature(draft: {
  name: string;
  selectedType: LocationContainerType | null;
  zone: string;
  areaRoom: string;
  pickSequenceInput: string;
  prefix: string;
  capacityInput: string;
  customCapacityMode: boolean;
  rolloverSelect: string;
  customRolloverPrefix: string;
}) {
  return JSON.stringify([
    draft.name,
    draft.selectedType,
    draft.zone,
    draft.areaRoom,
    draft.pickSequenceInput,
    draft.prefix,
    draft.capacityInput,
    draft.customCapacityMode,
    draft.rolloverSelect,
    draft.customRolloverPrefix,
  ]);
}

export function LocationFormDrawer({
  open,
  editingLocation,
  existingLocations,
  inventoryItems,
  onClose,
  onSave,
}: LocationFormDrawerProps) {
  const [name, setName] = useState('');
  const [selectedType, setSelectedType] = useState<LocationContainerType | null>(null);
  const [zone, setZone] = useState('pick_face');
  const [areaRoom, setAreaRoom] = useState('Main Floor');
  const [pickSequenceInput, setPickSequenceInput] = useState('1000');
  const [prefix, setPrefix] = useState('');
  const [capacityInput, setCapacityInput] = useState('50');
  const [customCapacityMode, setCustomCapacityMode] = useState(false);
  const [rolloverSelect, setRolloverSelect] = useState('');
  const [customRolloverPrefix, setCustomRolloverPrefix] = useState('');
  const [submittedOnce, setSubmittedOnce] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const capacityInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const initialSignatureRef = useRef('');
  const currentSignature = locationDraftSignature({
    name,
    selectedType,
    zone,
    areaRoom,
    pickSequenceInput,
    prefix,
    capacityInput,
    customCapacityMode,
    rolloverSelect,
    customRolloverPrefix,
  });
  const requestClose = () => {
    if (saving) return;
    if (confirmDiscard) {
      setConfirmDiscard(false);
      return;
    }
    if (initialSignatureRef.current && currentSignature !== initialSignatureRef.current) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };
  useLegacyDialog(open, dialogRef, requestClose, !saving);

  const roomSuggestions = useMemo(
    () => getExistingRoomSuggestions(existingLocations),
    [existingLocations],
  );

  const otherLocations = useMemo(
    () => existingLocations.filter((loc) => loc.id !== editingLocation?.id),
    [existingLocations, editingLocation],
  );

  // Hydrate form whenever the drawer opens or editing target changes
  useEffect(() => {
    if (!open) {
      return;
    }
    setSubmittedOnce(false);
    setSaving(false);
    setSaveError(null);
    setConfirmDiscard(false);

    if (editingLocation) {
      const nextName = editingLocation.name;
      const nextType = inferContainerTypeFromName(editingLocation.name);
      const rawZone = (editingLocation.zone || 'pick_face').trim();
      const isWarehouseZone = WAREHOUSE_ZONES.some((w) => w.id === rawZone.toLowerCase());
      const nextZone = isWarehouseZone ? rawZone.toLowerCase() : 'pick_face';
      const nextRoom = isWarehouseZone ? (roomSuggestions[0] ?? 'Main Floor') : rawZone;
      const nextPickSequence = String(editingLocation.pick_sequence ?? 1000);
      const nextPrefix = sanitizeSlotPrefix(editingLocation.prefix);
      const nextCapacity = String(editingLocation.max_capacity);
      const matchesPreset = CAPACITY_PRESETS.some(
        (preset) => preset.value === editingLocation.max_capacity,
      );
      const nextCustomCapacityMode = !matchesPreset;
      const cleanNext = editingLocation.next_prefix
        ? sanitizeSlotPrefix(editingLocation.next_prefix)
        : '';
      let nextRolloverSelect = '';
      let nextCustomRolloverPrefix = '';
      if (cleanNext) {
        const matchesExisting = otherLocations.some(
          (loc) => sanitizeSlotPrefix(loc.prefix) === cleanNext,
        );
        if (matchesExisting) {
          nextRolloverSelect = cleanNext;
        } else {
          nextRolloverSelect = CUSTOM_ROLLOVER_VALUE;
          nextCustomRolloverPrefix = cleanNext;
        }
      }

      setName(nextName);
      setSelectedType(nextType);
      setZone(nextZone);
      setAreaRoom(nextRoom);
      setPickSequenceInput(nextPickSequence);
      setPrefix(nextPrefix);
      setCapacityInput(nextCapacity);
      setCustomCapacityMode(nextCustomCapacityMode);
      setRolloverSelect(nextRolloverSelect);
      setCustomRolloverPrefix(nextCustomRolloverPrefix);
      initialSignatureRef.current = locationDraftSignature({
        name: nextName,
        selectedType: nextType,
        zone: nextZone,
        areaRoom: nextRoom,
        pickSequenceInput: nextPickSequence,
        prefix: nextPrefix,
        capacityInput: nextCapacity,
        customCapacityMode: nextCustomCapacityMode,
        rolloverSelect: nextRolloverSelect,
        customRolloverPrefix: nextCustomRolloverPrefix,
      });
    } else {
      const nextRoom = roomSuggestions[0] ?? 'Main Floor';
      const maxSeq = existingLocations.reduce((max, l) => {
        const seq = Number(l.pick_sequence);
        return Math.max(max, Number.isFinite(seq) ? seq : 1000);
      }, 0);
      const nextPickSequence = String(existingLocations.length > 0 ? maxSeq + 10 : 1000);
      setName('');
      setSelectedType(null);
      setZone('pick_face');
      setAreaRoom(nextRoom);
      setPickSequenceInput(nextPickSequence);
      setPrefix('');
      setCapacityInput('50');
      setCustomCapacityMode(false);
      setRolloverSelect('');
      setCustomRolloverPrefix('');
      initialSignatureRef.current = locationDraftSignature({
        name: '',
        selectedType: null,
        zone: 'pick_face',
        areaRoom: nextRoom,
        pickSequenceInput: nextPickSequence,
        prefix: '',
        capacityInput: '50',
        customCapacityMode: false,
        rolloverSelect: '',
        customRolloverPrefix: '',
      });
    }
  }, [open, editingLocation, existingLocations, otherLocations, roomSuggestions]);

  const activeAssignedCardCount = useMemo(
    () =>
      editingLocation
        ? getLocationActiveCardCount(editingLocation.id, inventoryItems)
        : 0,
    [editingLocation, inventoryItems],
  );

  const storedCardsInBox = editingLocation
    ? Math.max(editingLocation.last_sequence_num, activeAssignedCardCount)
    : 0;

  const parsedCapacity = Number.parseInt(capacityInput, 10);
  const resolvedRolloverPrefix =
    rolloverSelect === CUSTOM_ROLLOVER_VALUE
      ? sanitizeSlotPrefix(customRolloverPrefix)
      : sanitizeSlotPrefix(rolloverSelect);

  const validation = useMemo(
    () =>
      validateLocationDraft({
        draft: {
          name,
          zone,
          prefix,
          maxCapacity: Number.isFinite(parsedCapacity) ? parsedCapacity : 0,
          nextPrefix: resolvedRolloverPrefix || null,
        },
        existingLocations,
        editingLocation,
        activeAssignedCardCount,
      }),
    [
      name,
      zone,
      prefix,
      parsedCapacity,
      resolvedRolloverPrefix,
      existingLocations,
      editingLocation,
      activeAssignedCardCount,
    ],
  );

  const preview = useMemo(
    () =>
      buildSlotPreview(
        prefix || 'C',
        Number.isFinite(parsedCapacity) && parsedCapacity >= 1 ? parsedCapacity : 50,
        resolvedRolloverPrefix || null,
      ),
    [prefix, parsedCapacity, resolvedRolloverPrefix],
  );

  const parsedPickSeq = Number.isFinite(Number(pickSequenceInput))
    ? Math.max(0, Math.round(Number(pickSequenceInput)))
    : 1000;

  const walkOrderPlacement = useMemo(() => {
    const sorted = [...otherLocations].sort(
      (a, b) => (a.pick_sequence ?? 1000) - (b.pick_sequence ?? 1000),
    );
    const before = sorted.filter((l) => (l.pick_sequence ?? 1000) <= parsedPickSeq);
    const stopIndex = before.length + 1;
    const prevLoc = before[before.length - 1];
    const zoneLabel =
      WAREHOUSE_ZONES.find((z) => z.id === zone.trim().toLowerCase())?.label ??
      zone;
    if (prevLoc) {
      return `Stop #${stopIndex} · After ${prevLoc.name} (${prevLoc.pick_sequence ?? 1000}) · Zone: ${zoneLabel}`;
    }
    return `Stop #${stopIndex} · First in walk order · Zone: ${zoneLabel}`;
  }, [otherLocations, parsedPickSeq, zone]);

  if (!open) {
    return null;
  }

  const prefixChangedWithCards =
    Boolean(editingLocation) &&
    storedCardsInBox > 0 &&
    sanitizeSlotPrefix(prefix) !== sanitizeSlotPrefix(editingLocation?.prefix ?? '');

  const handleSelectType = (type: LocationContainerType) => {
    const isSame = selectedType === type;
    if (isSame) {
      setSelectedType(null);
      return;
    }
    setSelectedType(type);
    const meta = LOCATION_TYPE_OPTIONS.find((opt) => opt.type === type);
    if (!editingLocation && meta) {
      setCapacityInput(String(meta.suggestedCapacity));
      setCustomCapacityMode(false);
    }
  };

  const handleSelectCapacityPreset = (value: number | 'custom') => {
    if (value === 'custom') {
      setCustomCapacityMode(true);
      window.setTimeout(() => capacityInputRef.current?.focus(), 0);
      return;
    }
    setCustomCapacityMode(false);
    setCapacityInput(String(value));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmittedOnce(true);
    if (!validation.valid) {
      if (validation.nameError) {
        nameInputRef.current?.focus();
      } else if (validation.capacityError) {
        capacityInputRef.current?.focus();
      }
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      await onSave(
        {
          name: name.trim(),
          prefix: sanitizeSlotPrefix(prefix),
          zone: zone.trim() || 'pick_face',
          maxCapacity: Math.floor(parsedCapacity),
          nextPrefix: resolvedRolloverPrefix || null,
          pickSequence: Number.isFinite(Number(pickSequenceInput))
            ? Math.max(0, Math.round(Number(pickSequenceInput)))
            : 1000,
          slotCapacity: Math.floor(parsedCapacity),
        },
        editingLocation,
      );
      onClose();
    } catch (err) {
      setSaveError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not save this location. Check the fields and try again.',
      );
    } finally {
      setSaving(false);
    }
  };

  const cleanPreviewPrefix = sanitizeSlotPrefix(prefix) || 'C';
  const previewFitsCap =
    Number.isFinite(parsedCapacity) && parsedCapacity >= 1 ? parsedCapacity : 50;
  const lastPad = String(previewFitsCap).padStart(3, '0');
  const rolloverTargetLoc = otherLocations.find(
    (l) => sanitizeSlotPrefix(l.prefix) === resolvedRolloverPrefix,
  );
  const rolloverNextOpen = rolloverTargetLoc
    ? `${sanitizeSlotPrefix(rolloverTargetLoc.prefix)}-${String(rolloverTargetLoc.last_sequence_num + 1).padStart(3, '0')}`
    : resolvedRolloverPrefix
      ? `${resolvedRolloverPrefix}-001`
      : null;

  const displayPrefixForRolloverCopy = sanitizeSlotPrefix(prefix) || 'this box';

  const drawerContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/25 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="location-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) {
          requestClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="animate-modal-in flex max-h-[calc(100dvh-1.5rem)] w-full max-w-[740px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200 overscroll-contain-strict sm:max-h-[calc(100dvh-3rem)]"
      >
        {/* Sticky Header */}
        <div className="shrink-0 flex items-start justify-between gap-4 border-b border-slate-200 px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
          <div className="min-w-0">
            <h2
              id="location-drawer-title"
              className="text-base font-bold text-slate-900"
            >
              {editingLocation ? `Edit ${editingLocation.name}` : 'New Storage Location'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {editingLocation
                ? 'Update slot label, card limit, room, or overflow box.'
                : 'Configure a container with automatic numbered slots.'}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={saving}
            onClick={requestClose}
            aria-label="Close location form"
            icon={<X className="h-5 w-5" />}
          />
        </div>

        {/* Scrollable Form Body */}
        <form
          id="location-drawer-form"
          onSubmit={handleSubmit}
          noValidate
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain-strict px-6 py-3.5 space-y-3"
        >
          {/* 1. Location Name */}
          <div>
            <label
              htmlFor="loc-form-name"
              className="block text-xs font-semibold text-slate-800"
            >
              Location Name <span className="text-red-600">*</span>
            </label>
            <Input
              ref={nameInputRef}
              id="loc-form-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Singles Cabinet C, Weekend Show Binder, Bulk Box 02"
              invalid={Boolean(submittedOnce && validation.nameError)}
              className="mt-1"
            />
            {submittedOnce && validation.nameError ? (
              <p className="mt-1 flex items-start gap-1.5 text-xs font-medium text-red-700">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>{validation.nameError}</span>
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-slate-500">
                Human-friendly name for this box, cabinet, or binder (e.g., Singles Cabinet C).
              </p>
            )}
          </div>

          {/* 2. Type (optional quick selector) */}
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-800">
                Type <span className="font-normal text-slate-400">(optional)</span>
              </span>
              <span
                title="Pick a container style to pre-fill a typical card limit."
                className="inline-flex items-center text-slate-400 hover:text-slate-600 cursor-help"
              >
                <HelpCircle className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-2 sm:grid-cols-4 gap-2">
              {LOCATION_TYPE_OPTIONS.map((opt) => {
                const active = selectedType === opt.type;
                return (
                  <button
                    key={opt.type}
                    type="button"
                    onClick={() => handleSelectType(opt.type)}
                    className={`min-h-[44px] rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap sm:min-h-[38px] ${
                      active
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {opt.type}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Slot Label + Card Limit (2-column grid with capacity presets inside Card Limit column) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-start">
            <div>
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="loc-form-prefix"
                  className="text-xs font-semibold text-slate-800"
                >
                  Slot Label <span className="text-red-600">*</span>
                </label>
                <span
                  title="Short code printed on slots (e.g., A, B, BLK, SHOW). Auto-uppercases with no spaces."
                  className="inline-flex items-center text-slate-400 hover:text-slate-600 cursor-help"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                </span>
              </div>
              <Input
                id="loc-form-prefix"
                type="text"
                required
                maxLength={12}
                value={prefix}
                onChange={(e) => setPrefix(sanitizeSlotPrefix(e.target.value))}
                placeholder="e.g., C or SHOW"
                invalid={Boolean(submittedOnce && validation.prefixError)}
                className="mt-1 font-mono-tabular font-semibold uppercase tracking-wide placeholder:font-sans placeholder:normal-case placeholder:font-normal"
              />
              {submittedOnce && validation.prefixError ? (
                <p className="mt-1 flex items-start gap-1.5 text-xs font-medium text-red-700">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>{validation.prefixError}</span>
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  Short prefix for slots &amp; SKUs (e.g., C or SHOW).
                </p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="loc-form-capacity"
                  className="text-xs font-semibold text-slate-800"
                >
                  Card Limit <span className="text-red-600">*</span>
                </label>
                {editingLocation && storedCardsInBox > 0 && (
                  <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                    {storedCardsInBox.toLocaleString('en-US')} stored
                  </span>
                )}
              </div>
              <Input
                ref={capacityInputRef}
                id="loc-form-capacity"
                type="number"
                inputMode="numeric"
                min={validation.minAllowedCapacity}
                step={1}
                required
                value={capacityInput}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setCapacityInput(nextVal);
                  const num = Number.parseInt(nextVal, 10);
                  setCustomCapacityMode(!CAPACITY_PRESETS.some((p) => p.value === num));
                }}
                aria-label="Card Limit"
                placeholder="e.g., 50 or 500"
                numeric
                invalid={Boolean(validation.capacityError)}
                className="mt-1 font-mono-tabular font-semibold"
              />
              {validation.capacityError ? (
                <p className="mt-1 flex items-start gap-1.5 text-xs font-medium text-red-700 leading-relaxed">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>{validation.capacityError}</span>
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  Max cards before full or rollover (e.g., 50 for a binder).
                </p>
              )}
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {CAPACITY_PRESETS.map((preset) => {
                  const isSelected = !customCapacityMode && parsedCapacity === preset.value;
                  const belowStored =
                    Boolean(editingLocation) && preset.value < validation.minAllowedCapacity;
                  const compactLabel = preset.value >= 1000 ? `${preset.value / 1000}k` : preset.label;
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      disabled={belowStored}
                      onClick={() => handleSelectCapacityPreset(preset.value)}
                      className={`min-h-[44px] flex-1 rounded-lg border px-2 py-1 text-center font-mono-tabular text-[11px] font-semibold transition-colors whitespace-nowrap sm:min-h-[30px] ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                          : belowStored
                            ? 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {compactLabel}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => handleSelectCapacityPreset('custom')}
                  className={`min-h-[44px] rounded-lg border px-2.5 py-1 text-center text-[11px] font-semibold transition-colors whitespace-nowrap sm:min-h-[30px] ${
                    customCapacityMode
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Custom
                </button>
              </div>
            </div>
          </div>

          {prefixChangedWithCards && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 leading-relaxed">
              <Info className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
              <span>
                {storedCardsInBox.toLocaleString('en-US')}{' '}
                {storedCardsInBox === 1 ? 'card' : 'cards'} already in this box will keep{' '}
                {storedCardsInBox === 1 ? 'its' : 'their'} existing slot labels. New cards will use{' '}
                <span className="font-mono-tabular font-semibold">{prefix || 'the new label'}</span>.
              </span>
            </div>
          )}

          {/* 4. Area / Room */}
          <div className="space-y-1.5">
            <label
              htmlFor="loc-form-area"
              className="block text-xs font-semibold text-slate-800"
            >
              Area / Room
            </label>
            <Input
              id="loc-form-area"
              type="text"
              list="deckledger-room-suggestions"
              value={areaRoom}
              onChange={(e) => setAreaRoom(e.target.value)}
              placeholder="e.g., Main Floor, Floor Vault, Backroom"
              className="placeholder:text-slate-400"
            />
            <p className="text-[11px] text-slate-500">
              Physical room or display area where this container sits (e.g., Main Floor, Backroom).
            </p>
            <datalist id="deckledger-room-suggestions">
              {roomSuggestions.map((room) => (
                <option key={room} value={room} />
              ))}
            </datalist>
            <div className="flex flex-wrap gap-1.5">
              {Array.from(
                new Set([
                  'Main Floor',
                  'Floor Vault',
                  'Backroom',
                  'Show Kit',
                  'Main Counter',
                  ...roomSuggestions,
                ]),
              ).map((room) => {
                const isSelected = areaRoom.trim().toLowerCase() === room.toLowerCase();
                return (
                  <button
                    key={room}
                    type="button"
                    onClick={() => setAreaRoom(room)}
                    className={`min-h-[44px] rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap sm:min-h-[30px] ${
                      isSelected
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {room}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Warehouse Zone */}
          <div>
            <span className="block text-xs font-semibold text-slate-800">
              Warehouse Zone
            </span>
            <div className="mt-1.5 grid grid-cols-4 rounded-xl bg-slate-100 p-1 gap-1">
              {WAREHOUSE_ZONES.map((z) => {
                const active = zone.trim().toLowerCase() === z.id;
                return (
                  <button
                    key={z.id}
                    type="button"
                    onClick={() => setZone(z.id)}
                    className={`min-h-[32px] rounded-lg px-1.5 py-1 text-[11px] transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 font-semibold shadow-sm'
                        : 'text-slate-600 font-medium hover:text-slate-900'
                    }`}
                  >
                    {z.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 6. Overflow Box (full width) */}
          <div>
            <div className="flex items-center gap-1.5">
              <label
                htmlFor="loc-form-rollover"
                className="text-xs font-semibold text-slate-800"
              >
                Overflow Box <span className="font-normal text-slate-400">(optional)</span>
              </label>
            </div>
            <Select
              id="loc-form-rollover"
              value={rolloverSelect}
              onChange={(e) => setRolloverSelect(e.target.value)}
              className="mt-1.5"
            >
              <option value="">No automatic rollover</option>
              {otherLocations.map((loc) => (
                <option key={loc.id} value={sanitizeSlotPrefix(loc.prefix)}>
                  {loc.prefix} ({loc.name})
                </option>
              ))}
              <option value={CUSTOM_ROLLOVER_VALUE}>Custom label...</option>
            </Select>
            <p className="mt-1 text-[11px] text-slate-500">
              {rolloverTargetLoc
                ? `When ${preview.lastSlot} fills up, scans roll automatically to ${rolloverTargetLoc.name}.`
                : `Automatically continue assigning slots when ${displayPrefixForRolloverCopy} reaches its card limit.`}
            </p>
          </div>

          {rolloverSelect === CUSTOM_ROLLOVER_VALUE && (
            <div>
              <label
                htmlFor="loc-form-custom-rollover"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                New Rollover Slot Label
              </label>
              <Input
                id="loc-form-custom-rollover"
                type="text"
                maxLength={12}
                value={customRolloverPrefix}
                onChange={(e) => setCustomRolloverPrefix(sanitizeSlotPrefix(e.target.value))}
                placeholder="e.g., D or BLK2"
                className="font-mono-tabular font-semibold uppercase"
              />
            </div>
          )}

          {validation.rolloverError && (
            <p className="flex items-start gap-1.5 text-xs font-medium text-red-700">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>{validation.rolloverError}</span>
            </p>
          )}

          {/* 7. Live Chaos Inventory Preview Box (2x2 Mini-Grid) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
              <Layers className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              <span>Live Chaos Inventory Preview</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-wide text-slate-500">
                  Slot Range
                </div>
                <div className="mt-0.5 text-sm font-medium tabular-nums text-slate-800">
                  {preview.firstSlot} → {preview.lastSlot}{' '}
                  <span className="text-xs font-normal text-slate-500">
                    ({preview.fitsCount.toLocaleString('en-US')}{' '}
                    {preview.fitsCount === 1 ? 'card' : 'cards'})
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wide text-slate-500">
                  SKU Pattern
                </div>
                <div className="mt-0.5 font-mono-tabular text-sm font-medium text-slate-800">
                  DL-{cleanPreviewPrefix}-001 … DL-{cleanPreviewPrefix}-{lastPad}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wide text-slate-500">
                  Walk Order
                </div>
                <div className="mt-0.5 text-sm font-medium tabular-nums text-slate-800">
                  {walkOrderPlacement}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wide text-slate-500">
                  Rollover
                </div>
                <div className="mt-0.5 text-sm font-medium tabular-nums text-slate-800">
                  {rolloverTargetLoc && rolloverNextOpen
                    ? `Full at ${preview.fitsCount} → ${rolloverTargetLoc.name} (${rolloverNextOpen})`
                    : preview.rolloverSlot
                      ? `Full at ${preview.fitsCount} → ${preview.rolloverSlot}`
                      : 'No overflow box set'}
                </div>
              </div>
            </div>
          </div>
        </form>

        {/* Sticky Footer */}
        <div className="shrink-0 space-y-2.5 border-t border-slate-200 bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3.5 sm:px-6">
          {saveError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{saveError}</span>
            </div>
          )}
          <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <span className="hidden text-xs text-slate-500 sm:block">
              {editingLocation
                ? 'Changes apply to new slot assignments immediately.'
                : `New box · ${previewFitsCap.toLocaleString('en-US')} card capacity`}
            </span>
            <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end">
              <Button type="button" variant="secondary" disabled={saving} onClick={requestClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="location-drawer-form"
                loading={saving}
                disabled={saving || Boolean(validation.capacityError) || Boolean(validation.rolloverError)}
              >
                {saving
                  ? 'Saving...'
                  : editingLocation
                    ? 'Save Changes'
                    : 'Save Location'}
              </Button>
            </div>
          </div>
        </div>
      </div>
      {confirmDiscard && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="location-discard-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDiscard(false);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div>
              <h3 id="location-discard-title" className="text-base font-semibold text-slate-900">
                Discard unsaved location changes?
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">
                Your edits to this location have not been saved and will be lost.
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setConfirmDiscard(false)}>
                Keep editing
              </Button>
              <Button
                type="button"
                variant="dangerSolid"
                onClick={() => {
                  setConfirmDiscard(false);
                  onClose();
                }}
              >
                Discard changes
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(drawerContent, document.body)
    : drawerContent;
}

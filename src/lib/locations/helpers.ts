import {computeNextLocationSlot, formatSlotCode} from '@/src/lib/formatters';
import {
  formatInternalCopySku,
  parseSlotPositionFromCode,
} from '@/src/lib/locations/chaosInventory';
import type {InventoryItem, StorageLocation} from '@/src/types/domain';

export type LocationContainerType = 'Cabinet' | 'Binder' | 'Row Box' | 'Bulk Crate';

export interface LocationTypeMeta {
  type: LocationContainerType;
  suggestedCapacity: number;
  exampleName: string;
}

export const LOCATION_TYPE_OPTIONS: LocationTypeMeta[] = [
  {type: 'Cabinet', suggestedCapacity: 500, exampleName: 'Singles Cabinet C'},
  {type: 'Binder', suggestedCapacity: 50, exampleName: 'Weekend Show Binder'},
  {type: 'Row Box', suggestedCapacity: 500, exampleName: 'Row Box 03'},
  {type: 'Bulk Crate', suggestedCapacity: 1000, exampleName: 'Bulk Crate 02'},
];

export interface CapacityPresetOption {
  value: number;
  label: string;
  subtitle: string;
}

export const CAPACITY_PRESETS: CapacityPresetOption[] = [
  {value: 50, label: '50', subtitle: 'Small Binder'},
  {value: 100, label: '100', subtitle: 'Deck Box'},
  {value: 500, label: '500', subtitle: 'Row Box'},
  {value: 1000, label: '1,000', subtitle: 'Large Box'},
];

export const DEFAULT_ROOM_SUGGESTIONS = [
  'Floor Vault',
  'Backroom',
  'Show Kit',
  'Main Counter',
];

export type LocationStatusKind = 'full' | 'almost_full' | 'open';

export interface LocationStatusInfo {
  status: LocationStatusKind;
  label: 'Full' | 'Almost Full' | 'Open';
  used: number;
  capacity: number;
  percent: number;
  openSlots: number;
}

export interface SlotPreviewInfo {
  prefix: string;
  firstSlot: string;
  lastSlot: string;
  fitsCount: number;
  rolloverPrefix: string | null;
  rolloverSlot: string | null;
  summaryText: string;
  rolloverText: string | null;
}

export interface LocationDraftInput {
  name: string;
  zone: string;
  prefix: string;
  maxCapacity: number;
  nextPrefix: string | null;
}

export interface LocationValidationResult {
  valid: boolean;
  nameError: string | null;
  prefixError: string | null;
  capacityError: string | null;
  rolloverError: string | null;
  minAllowedCapacity: number;
}

export function sanitizeSlotPrefix(raw: string): string {
  return raw
    .replace(/\s+/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .toUpperCase()
    .slice(0, 12);
}

export function getLocationActiveCardCount(
  locationId: string,
  inventoryItems: InventoryItem[],
): number {
  return inventoryItems.filter(
    (item) => item.location_id === locationId && item.status !== 'archived',
  ).length;
}

export function getLocationActiveStoredCopies(
  locationId: string,
  inventoryItems: InventoryItem[],
): number {
  return inventoryItems.reduce((sum, item) => {
    if (
      item.location_id !== locationId ||
      item.deleted_at ||
      item.status === 'archived' ||
      item.status === 'sold_out' ||
      !(item.quantity > 0)
    ) {
      return sum;
    }
    return sum + item.quantity;
  }, 0);
}

export function getLocationUsedCount(
  loc: StorageLocation,
  inventoryItems?: InventoryItem[],
): number {
  const activeCards = inventoryItems ? getLocationActiveCardCount(loc.id, inventoryItems) : 0;
  return Math.max(0, loc.last_sequence_num, activeCards);
}

export function getLocationStatus(
  loc: StorageLocation,
  inventoryItems?: InventoryItem[],
): LocationStatusInfo {
  const capacity = Math.max(1, loc.max_capacity);
  const slotUsed = Math.max(0, loc.last_sequence_num);
  const used = inventoryItems
    ? getLocationActiveStoredCopies(loc.id, inventoryItems)
    : slotUsed;
  const rawPct = Math.round((used / capacity) * 100);
  const percent = Math.min(100, rawPct);
  const openSlots = Math.max(0, capacity - slotUsed);
  const slotPct = Math.round((slotUsed / capacity) * 100);

  if (slotUsed >= capacity) {
    return {
      status: 'full',
      label: 'Full',
      used,
      capacity,
      percent,
      openSlots: 0,
    };
  }

  if (slotPct >= 85) {
    return {
      status: 'almost_full',
      label: 'Almost Full',
      used,
      capacity,
      percent,
      openSlots,
    };
  }

  return {
    status: 'open',
    label: 'Open',
    used,
    capacity,
    percent,
    openSlots,
  };
}

export function getNextOpenSlotDisplay(loc: StorageLocation): {
  isOverflow: boolean;
  code: string;
  label: string;
} {
  const atCapacity = loc.last_sequence_num >= loc.max_capacity;
  if (!atCapacity) {
    const code = formatSlotCode(loc.prefix, loc.last_sequence_num + 1);
    return {isOverflow: false, code, label: code};
  }
  const targetPrefix = loc.next_prefix?.trim() || 'Next';
  const code = formatSlotCode(targetPrefix, 1);
  return {
    isOverflow: true,
    code,
    label: `${code} (Full — Overflow)`,
  };
}

export function buildSlotPreview(
  rawPrefix: string,
  maxCapacity: number,
  rawNextPrefix?: string | null,
): SlotPreviewInfo {
  const cleanPrefix = sanitizeSlotPrefix(rawPrefix) || 'A';
  const fitsCount = Number.isFinite(maxCapacity) && maxCapacity >= 1 ? Math.floor(maxCapacity) : 1;
  const firstSlot = formatSlotCode(cleanPrefix, 1);
  const lastSlot = formatSlotCode(cleanPrefix, fitsCount);
  const cleanNext = rawNextPrefix ? sanitizeSlotPrefix(rawNextPrefix) : '';
  const rolloverPrefix = cleanNext && cleanNext !== cleanPrefix ? cleanNext : null;
  const rolloverSlot = rolloverPrefix ? formatSlotCode(rolloverPrefix, 1) : null;

  const fitsLabel = fitsCount.toLocaleString('en-US');
  const summaryText = `First slot: ${firstSlot} · Last slot: ${lastSlot} · Fits ${fitsLabel} ${fitsCount === 1 ? 'card' : 'cards'}.`;
  const rolloverText = rolloverSlot ? `When full, rolls over to ${rolloverSlot}.` : null;

  return {
    prefix: cleanPrefix,
    firstSlot,
    lastSlot,
    fitsCount,
    rolloverPrefix,
    rolloverSlot,
    summaryText,
    rolloverText,
  };
}

export function inferContainerTypeFromName(name: string): LocationContainerType | null {
  const lower = name.toLowerCase();
  if (lower.includes('cabinet') || lower.includes('vault') || lower.includes('case')) {
    return 'Cabinet';
  }
  if (lower.includes('binder') || lower.includes('folio')) {
    return 'Binder';
  }
  if (lower.includes('bulk') || lower.includes('crate')) {
    return 'Bulk Crate';
  }
  if (lower.includes('row') || lower.includes('box')) {
    return 'Row Box';
  }
  return null;
}

export function getExistingRoomSuggestions(locations: StorageLocation[]): string[] {
  const seen = new Map<string, string>();
  for (const loc of locations) {
    const trimmed = loc.zone.trim();
    if (trimmed && !seen.has(trimmed.toLowerCase())) {
      seen.set(trimmed.toLowerCase(), trimmed);
    }
  }
  for (const fallback of DEFAULT_ROOM_SUGGESTIONS) {
    if (!seen.has(fallback.toLowerCase())) {
      seen.set(fallback.toLowerCase(), fallback);
    }
  }
  return Array.from(seen.values());
}

export function validateLocationDraft(params: {
  draft: LocationDraftInput;
  existingLocations: StorageLocation[];
  editingLocation: StorageLocation | null;
  activeAssignedCardCount: number;
}): LocationValidationResult {
  const {draft, existingLocations, editingLocation, activeAssignedCardCount} = params;
  const cleanName = draft.name.trim();
  const cleanPrefix = sanitizeSlotPrefix(draft.prefix);
  const cleanRollover = draft.nextPrefix ? sanitizeSlotPrefix(draft.nextPrefix) : '';
  const minAllowedCapacity = editingLocation
    ? Math.max(1, editingLocation.last_sequence_num, activeAssignedCardCount)
    : 1;

  let nameError: string | null = null;
  if (!cleanName) {
    nameError = 'Enter a box or binder name (for example, Singles Cabinet C).';
  }

  let prefixError: string | null = null;
  if (!cleanPrefix) {
    prefixError = 'Enter a short slot label such as A, B, BLK, or SHOW.';
  } else {
    const duplicate = existingLocations.find(
      (loc) =>
        loc.id !== editingLocation?.id &&
        sanitizeSlotPrefix(loc.prefix) === cleanPrefix,
    );
    if (duplicate) {
      prefixError = `Slot label "${cleanPrefix}" is already used by ${duplicate.name}. Choose a different short code.`;
    }
  }

  let capacityError: string | null = null;
  if (!Number.isFinite(draft.maxCapacity) || draft.maxCapacity < 1) {
    capacityError = 'Enter a card limit of at least 1.';
  } else if (editingLocation && draft.maxCapacity < minAllowedCapacity) {
    capacityError = `Card limit must be at least ${minAllowedCapacity.toLocaleString('en-US')} because ${minAllowedCapacity.toLocaleString('en-US')} ${minAllowedCapacity === 1 ? 'card is' : 'cards are'} currently stored in this box. Move cards out first or increase the limit.`;
  }

  let rolloverError: string | null = null;
  if (cleanRollover && cleanRollover === cleanPrefix) {
    rolloverError = 'Rollover label must be different from this box’s own slot label.';
  }

  return {
    valid: !nameError && !prefixError && !capacityError && !rolloverError,
    nameError,
    prefixError,
    capacityError,
    rolloverError,
    minAllowedCapacity,
  };
}

export function computeLocationsSummary(
  locations: StorageLocation[],
  inventoryItems?: InventoryItem[],
): {
  totalBoxes: number;
  totalUsed: number;
  totalCapacity: number;
  fullCount: number;
  almostFullCount: number;
} {
  let totalUsed = 0;
  let totalCapacity = 0;
  let fullCount = 0;
  let almostFullCount = 0;

  for (const loc of locations) {
    const st = getLocationStatus(loc, inventoryItems);
    totalUsed += st.used;
    totalCapacity += st.capacity;
    if (st.status === 'full') {
      fullCount += 1;
    } else if (st.status === 'almost_full') {
      almostFullCount += 1;
    }
  }

  return {
    totalBoxes: locations.length,
    totalUsed,
    totalCapacity,
    fullCount,
    almostFullCount,
  };
}

export interface DeleteReassignmentPlan {
  updatedItems: InventoryItem[];
  updatedLocations: StorageLocation[];
  movedCount: number;
  destinationName: string | null;
}

/**
 * Prepares an atomic reassignment & deletion plan when removing a storage location.
 * If a destinationLocationId is supplied, every active card in the source location
 * receives a sequential slot in the destination box (rolling over if it fills up).
 */
export function planDeleteLocationWithReassignment(params: {
  sourceLocation: StorageLocation;
  destinationLocationId: string | null;
  locations: StorageLocation[];
  inventoryItems: InventoryItem[];
}): DeleteReassignmentPlan {
  const {sourceLocation, destinationLocationId, locations, inventoryItems} = params;
  const now = new Date().toISOString();

  const cardsToMove = inventoryItems.filter(
    (item) => item.location_id === sourceLocation.id && item.status !== 'archived',
  );

  if (cardsToMove.length === 0) {
    return {
      updatedItems: [],
      updatedLocations: [],
      movedCount: 0,
      destinationName: null,
    };
  }

  // Remaining locations excluding the deleted box
  let workingLocations = locations.filter((l) => l.id !== sourceLocation.id);
  const destination = destinationLocationId
    ? workingLocations.find((l) => l.id === destinationLocationId) ?? null
    : null;

  if (!destination) {
    // Only reached when no other box exists in the workspace
    const updatedItems = cardsToMove.map((item) => ({
      ...item,
      location_id: null,
      location_slot: null,
      slot_position: null,
      internal_sku: null,
      updated_at: now,
    }));
    return {
      updatedItems,
      updatedLocations: [],
      movedCount: updatedItems.length,
      destinationName: null,
    };
  }

  const touchedLocationIds = new Set<string>();
  const updatedItems: InventoryItem[] = [];

  for (const item of cardsToMove) {
    const alloc = computeNextLocationSlot(workingLocations, destination.id);
    workingLocations = alloc.updatedLocations;
    touchedLocationIds.add(alloc.targetLocationId);
    if (alloc.createdLocation) {
      touchedLocationIds.add(alloc.createdLocation.id);
    }
    const targetLoc = workingLocations.find((l) => l.id === alloc.targetLocationId);
    const parsedPos = parseSlotPositionFromCode(alloc.slotCode);
    updatedItems.push({
      ...item,
      location_id: alloc.targetLocationId,
      location_slot: alloc.slotCode,
      slot_position: parsedPos,
      internal_sku:
        parsedPos != null
          ? formatInternalCopySku(targetLoc?.prefix || targetLoc?.name || destination.prefix || 'LOC', parsedPos)
          : null,
      updated_at: now,
    });
  }

  const updatedLocations = workingLocations.filter((loc) => touchedLocationIds.has(loc.id));

  return {
    updatedItems,
    updatedLocations,
    movedCount: updatedItems.length,
    destinationName: destination.name,
  };
}

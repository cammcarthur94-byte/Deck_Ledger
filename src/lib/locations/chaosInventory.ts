import type {InventoryItem, StorageLocation} from '@/src/types/domain';

export const WAREHOUSE_ZONES = [
  {id: 'pick_face', label: 'Pick Face'},
  {id: 'overstock', label: 'Overstock'},
  {id: 'buylist', label: 'Buylist'},
  {id: 'bulk', label: 'Bulk'},
] as const;

export type WarehouseZone = (typeof WAREHOUSE_ZONES)[number]['id'];

export function getZonePriority(zone: string | null | undefined): number {
  const z = (zone ?? '').trim().toLowerCase();
  if (z === 'pick_face') return 0;
  if (z === 'buylist') return 1;
  if (z === 'bulk') return 2;
  if (z === 'overstock') return 3;
  return 1;
}

export function sortLocationsByPickSequence(
  locations: StorageLocation[],
): StorageLocation[] {
  return [...locations].sort((a, b) => {
    const seqA = typeof a.pick_sequence === 'number' ? a.pick_sequence : 1000;
    const seqB = typeof b.pick_sequence === 'number' ? b.pick_sequence : 1000;
    if (seqA !== seqB) return seqA - seqB;
    return a.name.localeCompare(b.name);
  });
}

export function autoSpacePickSequences(
  locations: StorageLocation[],
  step = 10,
  start = 1000,
): StorageLocation[] {
  return sortLocationsByPickSequence(locations).map((loc, idx) => ({
    ...loc,
    pick_sequence: start + idx * step,
  }));
}

export function parseSlotPositionFromCode(slotCode: string | null | undefined): number | null {
  if (!slotCode) return null;
  const match = slotCode.trim().match(/(\d+)$/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function formatInventorySlotLabel(
  item: Pick<InventoryItem, 'location_slot' | 'slot_position'>,
  loc: Pick<StorageLocation, 'prefix' | 'name'> | null | undefined,
): string {
  const pos = item.slot_position ?? parseSlotPositionFromCode(item.location_slot);
  if (loc && pos != null) {
    return `${loc.prefix || loc.name} · #${String(pos).padStart(3, '0')}`;
  }
  if (item.location_slot) {
    return item.location_slot;
  }
  if (loc) {
    return loc.prefix || loc.name;
  }
  return 'Unassigned';
}

export function formatInternalCopySku(
  locationPrefixOrName: string,
  slotPosition: number,
): string {
  const raw = locationPrefixOrName
    .toUpperCase()
    .replace(/^BATCH-/i, 'B')
    .replace(/[^A-Z0-9]/g, '');
  const code = raw.slice(0, 6) || 'LOC';
  const pos = Math.max(1, Math.floor(slotPosition));
  const padded = String(pos).padStart(3, '0');
  return `DL-${code}-${padded}`;
}

export function suggestNextBatchName(currentName: string): {
  nextName: string;
  nextPrefix: string;
} {
  const match = currentName.match(/^(.*?)(\d+)$/);
  if (match) {
    const base = match[1];
    const numStr = match[2];
    const nextNum = Number.parseInt(numStr, 10) + 1;
    const padded = String(nextNum).padStart(numStr.length, '0');
    const nextName = `${base}${padded}`;
    const cleanPrefix = nextName
      .toUpperCase()
      .replace(/^BATCH-/i, 'B')
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6);
    return {nextName, nextPrefix: cleanPrefix || 'BATCH'};
  }
  const nextName = `${currentName}-2`;
  return {
    nextName,
    nextPrefix: nextName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'BATCH',
  };
}

export interface ChaosSlotAssignmentResult {
  location: StorageLocation;
  slotPosition: number;
  internalSku: string;
  rolledOverFromId: string | null;
  needsNewBatchPrompt: boolean;
  suggestedNextBatch: {nextName: string; nextPrefix: string; nextPickSequence: number} | null;
}

export function assignNextChaosSlot(params: {
  targetLocation: StorageLocation;
  allLocations: StorageLocation[];
}): ChaosSlotAssignmentResult {
  const {targetLocation, allLocations} = params;
  const capacity =
    typeof targetLocation.slot_capacity === 'number' && targetLocation.slot_capacity > 0
      ? targetLocation.slot_capacity
      : targetLocation.max_capacity > 0
        ? targetLocation.max_capacity
        : null;
  const currentCount =
    typeof targetLocation.current_slot_count === 'number'
      ? targetLocation.current_slot_count
      : targetLocation.last_sequence_num ?? 0;

  const nextPos = currentCount + 1;

  if (capacity !== null && nextPos > capacity) {
    const sorted = sortLocationsByPickSequence(allLocations);
    const nextByPrefix = targetLocation.next_prefix
      ? sorted.find(
          (l) =>
            l.id !== targetLocation.id &&
            l.prefix.toUpperCase() === targetLocation.next_prefix?.toUpperCase() &&
            ((l.slot_capacity ?? l.max_capacity) <= 0 ||
              (l.current_slot_count ?? l.last_sequence_num ?? 0) <
                (l.slot_capacity ?? l.max_capacity)),
        )
      : undefined;

    const nextOpen =
      nextByPrefix ??
      sorted.find((l) => {
        if (l.id === targetLocation.id || !l.is_active) return false;
        const cap = l.slot_capacity ?? l.max_capacity;
        const used = l.current_slot_count ?? l.last_sequence_num ?? 0;
        return cap <= 0 || used < cap;
      });

    if (nextOpen) {
      const rolledPos = (nextOpen.current_slot_count ?? nextOpen.last_sequence_num ?? 0) + 1;
      return {
        location: nextOpen,
        slotPosition: rolledPos,
        internalSku: formatInternalCopySku(nextOpen.prefix || nextOpen.name, rolledPos),
        rolledOverFromId: targetLocation.id,
        needsNewBatchPrompt: false,
        suggestedNextBatch: null,
      };
    }

    const baseSeq =
      typeof targetLocation.pick_sequence === 'number' ? targetLocation.pick_sequence : 1000;
    const nextBatch = suggestNextBatchName(targetLocation.name || targetLocation.prefix);
    return {
      location: targetLocation,
      slotPosition: nextPos,
      internalSku: formatInternalCopySku(
        targetLocation.prefix || targetLocation.name,
        nextPos,
      ),
      rolledOverFromId: null,
      needsNewBatchPrompt: true,
      suggestedNextBatch: {
        ...nextBatch,
        nextPickSequence: baseSeq + 10,
      },
    };
  }

  return {
    location: targetLocation,
    slotPosition: nextPos,
    internalSku: formatInternalCopySku(
      targetLocation.prefix || targetLocation.name,
      nextPos,
    ),
    rolledOverFromId: null,
    needsNewBatchPrompt: false,
    suggestedNextBatch: null,
  };
}

export function computeDaysInStock(createdAt: string, nowMs = Date.now()): number {
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / 86_400_000));
}

export function isLowValueBulkItem(item: InventoryItem, maxPriceUsd = 1): boolean {
  if (item.quantity <= 0) return false;
  const price =
    item.list_price > 0
      ? item.list_price
      : typeof item.market_price_usd === 'number' && item.market_price_usd > 0
        ? item.market_price_usd
        : typeof item.market_price === 'number' && item.market_price > 0
          ? item.market_price
          : 0;
  return price < maxPriceUsd;
}

export function resequenceItemsToBatch(params: {
  items: InventoryItem[];
  targetLocation: StorageLocation;
}): {
  updatedItems: InventoryItem[];
  updatedLocation: StorageLocation;
} {
  const {items, targetLocation} = params;
  const now = new Date().toISOString();
  let nextPos =
    (typeof targetLocation.current_slot_count === 'number'
      ? targetLocation.current_slot_count
      : targetLocation.last_sequence_num ?? 0) + 1;
  const prefix = (targetLocation.prefix || targetLocation.name || 'LOC')
    .toUpperCase()
    .replace(/\s+/g, '');

  const updatedItems = items.map((item) => {
    const pos = nextPos;
    nextPos += 1;
    const padded = String(pos).padStart(3, '0');
    return {
      ...item,
      location_id: targetLocation.id,
      slot_position: pos,
      internal_sku: formatInternalCopySku(targetLocation.prefix || targetLocation.name, pos),
      location_slot: `${prefix}-${padded}`,
      updated_at: now,
    };
  });

  const finalCount = nextPos - 1;
  const updatedLocation: StorageLocation = {
    ...targetLocation,
    current_slot_count: finalCount,
    last_sequence_num: Math.max(targetLocation.last_sequence_num ?? 0, finalCount),
    updated_at: now,
  };

  return {updatedItems, updatedLocation};
}

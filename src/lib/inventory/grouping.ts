import {
  getInventoryCardName,
  getInventoryCollectorNumber,
  stripTrailingSetCode,
} from '@/src/lib/inventory/normalize';
import {formatInventorySlotLabel} from '@/src/lib/locations/chaosInventory';
import {normalizeFinish} from '@/src/lib/scanning/foil-detection';
import type {InventoryItem, StorageLocation} from '@/src/types/domain';

/**
 * Canonical grouping key for consolidating identical card printings
 * (name, set, collector number, normalized finish, condition, bulk flag).
 */
export function getInventoryGroupKey(item: InventoryItem): string {
  return [
    getInventoryCardName(item).trim().toLowerCase(),
    stripTrailingSetCode(item.set_name).trim().toLowerCase(),
    getInventoryCollectorNumber(item).trim().toLowerCase(),
    normalizeFinish(item.finish || 'normal'),
    item.condition.trim().toUpperCase(),
    item.is_bulk ? 'bulk' : 'single',
  ].join('::');
}

function normalizeSlotIdentity(item: InventoryItem): string {
  return [
    item.location_id ?? '',
    (item.location_slot ?? '').trim().toUpperCase(),
    item.slot_position ?? '',
  ].join('::');
}

function hasDistinctLotsOrLocations(lots: InventoryItem[]): boolean {
  if (lots.length <= 1) return false;
  const firstSlot = normalizeSlotIdentity(lots[0]);
  const firstCost = Number(lots[0].cost_basis ?? 0);
  const firstList = Number(lots[0].list_price ?? 0);
  return lots.some(
    (lot) =>
      normalizeSlotIdentity(lot) !== firstSlot ||
      Number(lot.cost_basis ?? 0) !== firstCost ||
      Number(lot.list_price ?? 0) !== firstList,
  );
}

/**
 * Groups inventory items sharing the same canonical card identity, finish, and condition.
 * Sums quantities onto a single parent row and records expandable lot details when
 * copies span multiple locations or have distinct cost/list prices.
 */
export function groupInventoryItems(items: InventoryItem[]): {
  groupedInventory: InventoryItem[];
  lotsByPrimaryId: Map<string, InventoryItem[]>;
} {
  const groups = new Map<string, InventoryItem[]>();
  for (const item of items) {
    if (item.deleted_at) continue;
    const key = getInventoryGroupKey(item);
    const list = groups.get(key);
    if (list) {
      list.push(item);
    } else {
      groups.set(key, [item]);
    }
  }

  const groupedInventory: InventoryItem[] = [];
  const lotsByPrimaryId = new Map<string, InventoryItem[]>();

  for (const lots of groups.values()) {
    if (lots.length === 1) {
      groupedInventory.push(lots[0]);
      continue;
    }

    const totalQty = lots.reduce((sum, l) => sum + Math.max(0, l.quantity), 0);
    groupedInventory.push({
      ...lots[0],
      quantity: totalQty,
    });

    if (hasDistinctLotsOrLocations(lots)) {
      lotsByPrimaryId.set(lots[0].id, lots);
    }
  }

  return {groupedInventory, lotsByPrimaryId};
}

/**
 * Builds a map from canonical inventory group key to deduplicated slot pill labels.
 */
export function buildDeduplicatedLocationsMap(
  items: InventoryItem[],
  storageLocations: StorageLocation[],
): Map<string, Array<{itemId: string; label: string}>> {
  const map = new Map<string, Array<{itemId: string; label: string}>>();
  for (const item of items) {
    if (item.deleted_at || item.quantity <= 0) continue;
    const loc = storageLocations.find((l) => l.id === item.location_id);
    if (!loc && !item.location_slot && item.slot_position == null) continue;
    const key = getInventoryGroupKey(item);
    const label = formatInventorySlotLabel(item, loc);
    const list = map.get(key) ?? [];
    if (!list.some((existing) => existing.label === label)) {
      list.push({itemId: item.id, label});
    }
    map.set(key, list);
  }
  return map;
}

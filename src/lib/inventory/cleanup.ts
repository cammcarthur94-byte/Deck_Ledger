import type {InventoryItem} from '@/src/types/domain';

export interface DuplicateGroup {
  key: string;
  items: InventoryItem[];
  totalQuantity: number;
  highestListPrice: number;
}

export function findMissingCostItems(items: InventoryItem[]): InventoryItem[] {
  return items.filter((i) => i.status !== 'archived' && i.cost_basis <= 0);
}

export function findMissingLocationItems(items: InventoryItem[]): InventoryItem[] {
  return items.filter((i) => i.status !== 'archived' && (!i.location_slot || !i.location_id));
}

export function findUnpricedItems(items: InventoryItem[]): InventoryItem[] {
  return items.filter(
    (i) =>
      i.status !== 'archived' &&
      !i.deleted_at &&
      !i.is_bulk &&
      !i.exclude_from_listing &&
      !i.manual_price_override &&
      i.list_price <= 0,
  );
}

export function buildDuplicateKey(item: InventoryItem): string {
  return [
    item.category.trim().toLowerCase(),
    item.title.trim().toLowerCase(),
    item.set_name.trim().toLowerCase(),
    item.card_number.trim().toLowerCase(),
    item.condition.trim().toLowerCase(),
    item.finish.trim().toLowerCase(),
    item.location_id ?? 'unassigned',
    (item.location_slot ?? '').trim().toLowerCase(),
  ].join('|');
}

export function findDuplicateGroups(items: InventoryItem[]): DuplicateGroup[] {
  const groups = new Map<string, InventoryItem[]>();
  for (const item of items) {
    if (item.status === 'archived') {
      continue;
    }
    const key = buildDuplicateKey(item);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }

  return Array.from(groups.entries())
    .filter(([, list]) => list.length > 1)
    .map(([key, list]) => ({
      key,
      items: list,
      totalQuantity: list.reduce((sum, i) => sum + i.quantity, 0),
      highestListPrice: Math.max(...list.map((i) => i.list_price)),
    }));
}

export function mergeDuplicateGroup(items: InventoryItem[]): {
  mergedItem: InventoryItem;
  deleteIds: string[];
} {
  if (items.length < 2) {
    throw new Error('At least two items are required to merge duplicates.');
  }

  const sorted = [...items].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const primary = sorted[0];
  const rest = sorted.slice(1);

  const totalQuantity = sorted.reduce((sum, i) => sum + Math.max(0, i.quantity), 0);
  const highestListPrice = Math.max(...sorted.map((i) => i.list_price));
  const validMarketPrices = sorted
    .map((i) => i.market_price)
    .filter((p): p is number => p !== null && Number.isFinite(p));
  const highestMarketPrice = validMarketPrices.length > 0 ? Math.max(...validMarketPrices) : null;
  const firstPositiveCost = sorted.find((i) => i.cost_basis > 0)?.cost_basis ?? primary.cost_basis;
  const firstLocation = sorted.find((i) => i.location_id && i.location_slot);

  const combinedNotes = Array.from(
    new Set(
      sorted
        .map((i) => i.notes?.trim())
        .filter((n): n is string => Boolean(n && n.length > 0)),
    ),
  ).join(' | ');

  const mergedItem: InventoryItem = {
    ...primary,
    quantity: totalQuantity,
    list_price: highestListPrice,
    market_price: highestMarketPrice,
    cost_basis: firstPositiveCost,
    location_id: primary.location_id ?? firstLocation?.location_id ?? null,
    location_slot: primary.location_slot ?? firstLocation?.location_slot ?? null,
    notes: combinedNotes,
    status: totalQuantity === 0 ? 'sold_out' : primary.status === 'sold_out' ? 'in_stock' : primary.status,
    updated_at: new Date().toISOString(),
  };

  return {
    mergedItem,
    deleteIds: rest.map((r) => r.id),
  };
}

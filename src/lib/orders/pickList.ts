import {
  getZonePriority,
} from '@/src/lib/locations/chaosInventory';
import type {
  InventoryItem,
  Order,
  OrderItem,
  OrderPlatform,
  StorageLocation,
} from '@/src/types/domain';

export type PickListSortMode = 'by_location' | 'alphabetical' | 'by_order';

export interface PickListRow {
  rowId: string;
  orderId: string;
  externalOrderId: string;
  platform: OrderPlatform;
  orderStatus: Order['status'];
  buyerName: string;
  orderedAt: string;
  inventoryItemId: string | null;
  sku: string;
  internalSku?: string | null;
  slotPosition?: number | null;
  pickSequence?: number;
  zone?: string;
  title: string;
  category: string;
  setName: string;
  condition: string;
  finish: string;
  language: string;
  quantity: number;
  unitPrice: number;
  locationName: string;
  locationSlot: string;
}

export function compareLocationSlots(aSlot: string, bSlot: string): number {
  const aUnassigned = !aSlot || aSlot === 'Unassigned';
  const bUnassigned = !bSlot || bSlot === 'Unassigned';
  if (aUnassigned && !bUnassigned) {
    return 1;
  }
  if (!aUnassigned && bUnassigned) {
    return -1;
  }
  if (aUnassigned && bUnassigned) {
    return 0;
  }

  const parseSlot = (slot: string): {prefix: string; num: number} => {
    const match = slot.match(/^([A-Za-z0-9]+?)-(\d+)$/);
    if (!match) {
      return {prefix: slot, num: Number.MAX_SAFE_INTEGER};
    }
    return {prefix: match[1].toUpperCase(), num: Number.parseInt(match[2], 10)};
  };

  const pa = parseSlot(aSlot);
  const pb = parseSlot(bSlot);
  const prefixCmp = pa.prefix.localeCompare(pb.prefix);
  if (prefixCmp !== 0) {
    return prefixCmp;
  }
  return pa.num - pb.num;
}

export function buildPickListRows(params: {
  orders: Order[];
  orderItems: OrderItem[];
  inventoryItems: InventoryItem[];
  storageLocations: StorageLocation[];
  includeStatuses?: Array<Order['status']>;
  platformFilter?: 'all' | OrderPlatform;
  sortMode?: PickListSortMode;
}): PickListRow[] {
  const statuses = new Set(params.includeStatuses ?? (['paid', 'pending'] as const));
  const sortMode = params.sortMode ?? 'by_location';

  const matchingOrders = params.orders.filter(
    (ord) =>
      statuses.has(ord.status) &&
      (!params.platformFilter ||
        params.platformFilter === 'all' ||
        ord.platform === params.platformFilter),
  );
  const orderMap = new Map(matchingOrders.map((o) => [o.id, o]));
  const invMap = new Map(params.inventoryItems.map((i) => [i.id, i]));
  const locMap = new Map(params.storageLocations.map((l) => [l.id, l]));

  const rows: PickListRow[] = [];

  for (const line of params.orderItems) {
    const order = orderMap.get(line.order_id);
    if (!order) {
      continue;
    }
    const inv = line.inventory_item_id ? invMap.get(line.inventory_item_id) : undefined;
    const loc = inv?.location_id ? locMap.get(inv.location_id) : undefined;
    rows.push({
      rowId: line.id,
      orderId: order.id,
      externalOrderId: order.external_order_id,
      platform: order.platform,
      orderStatus: order.status,
      buyerName: order.buyer_name,
      orderedAt: order.ordered_at,
      inventoryItemId: line.inventory_item_id,
      sku: line.sku,
      internalSku: inv?.internal_sku ?? null,
      slotPosition: typeof inv?.slot_position === 'number' ? inv.slot_position : null,
      pickSequence: typeof loc?.pick_sequence === 'number' ? loc.pick_sequence : 1000,
      zone: loc?.zone ?? 'pick_face',
      title: line.title,
      category: inv?.category ?? '',
      setName: inv?.set_name ?? '',
      condition: inv?.condition ?? 'NM',
      finish: inv?.finish ?? 'normal',
      language: inv?.language ?? 'EN',
      quantity: line.quantity,
      unitPrice: line.unit_price,
      locationName: loc?.name ?? 'Unassigned',
      locationSlot: inv?.location_slot || 'Unassigned',
    });
  }

  return rows.sort((a, b) => {
    if (sortMode === 'alphabetical') {
      const titleCmp = a.title.localeCompare(b.title);
      if (titleCmp !== 0) return titleCmp;
      return a.setName.localeCompare(b.setName);
    }
    if (sortMode === 'by_location') {
      const zoneCmp = getZonePriority(a.zone) - getZonePriority(b.zone);
      if (zoneCmp !== 0) return zoneCmp;
      const seqA = a.pickSequence ?? 1000;
      const seqB = b.pickSequence ?? 1000;
      if (seqA !== seqB) {
        return seqA - seqB;
      }
      const locCmp = a.locationName.localeCompare(b.locationName);
      if (locCmp !== 0) return locCmp;
      if (
        a.slotPosition != null &&
        b.slotPosition != null &&
        a.slotPosition !== b.slotPosition
      ) {
        return a.slotPosition - b.slotPosition;
      }
      const slotCmp = compareLocationSlots(a.locationSlot, b.locationSlot);
      if (slotCmp !== 0) {
        return slotCmp;
      }
      return a.externalOrderId.localeCompare(b.externalOrderId);
    }
    const orderCmp = a.externalOrderId.localeCompare(b.externalOrderId);
    if (orderCmp !== 0) {
      return orderCmp;
    }
    return compareLocationSlots(a.locationSlot, b.locationSlot);
  });
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  const formulaProtected = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(formulaProtected)) {
    return `"${formulaProtected.replace(/"/g, '""')}"`;
  }
  return formulaProtected;
}

export function exportPickListCsv(rows: PickListRow[]): string {
  const headers = [
    'Location Slot',
    'Storage Box',
    'Order ID',
    'Channel',
    'Order Status',
    'Buyer',
    'SKU',
    'Card Title',
    'Set',
    'Condition',
    'Qty to Pull',
    'Unit Price',
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.locationSlot,
        row.locationName,
        `#${row.externalOrderId}`,
        row.platform.toUpperCase(),
        row.orderStatus,
        row.buyerName,
        row.sku,
        row.title,
        row.setName,
        row.condition,
        row.quantity,
        row.unitPrice.toFixed(2),
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return lines.join('\n');
}

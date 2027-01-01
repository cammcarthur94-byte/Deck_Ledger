import {
  compareChaosLocations,
  parseChaosCode,
} from '@/src/lib/locations/chaosAllocator';
import {
  getZonePriority,
} from '@/src/lib/locations/chaosInventory';
import type {
  InventoryItem,
  InventoryLotItem,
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
  isLotComponent?: boolean;
  parentLotId?: string;
  parentLotTitle?: string;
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

  return compareChaosLocations(aSlot, bSlot);
}

export function buildPickListRows(params: {
  orders: Order[];
  orderItems: OrderItem[];
  inventoryItems: InventoryItem[];
  inventoryLotItems?: InventoryLotItem[];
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
  const lotItemsByLot = new Map<string, InventoryLotItem[]>();
  for (const lotItem of params.inventoryLotItems ?? []) {
    const list = lotItemsByLot.get(lotItem.lot_item_id) ?? [];
    list.push(lotItem);
    lotItemsByLot.set(lotItem.lot_item_id, list);
  }

  const rows: PickListRow[] = [];

  for (const line of params.orderItems) {
    const order = orderMap.get(line.order_id);
    if (!order) {
      continue;
    }
    const inv = line.inventory_item_id ? invMap.get(line.inventory_item_id) : undefined;
    if (inv?.item_type === 'lot' && line.inventory_item_id) {
      const lotComponents = lotItemsByLot.get(line.inventory_item_id) ?? [];
      const totalComponentCards = lotComponents.reduce(
        (sum, component) => sum + Math.max(0, Number(component.quantity) || 0),
        0,
      );
      if (lotComponents.length > 0) {
        const orderedComponents = [...lotComponents].sort((a, b) => {
          const aInv = a.component_item_id ? invMap.get(a.component_item_id) : undefined;
          const bInv = b.component_item_id ? invMap.get(b.component_item_id) : undefined;
          const aLoc = aInv?.location_id ? locMap.get(aInv.location_id) : undefined;
          const bLoc = bInv?.location_id ? locMap.get(bInv.location_id) : undefined;
          const seqA = typeof aLoc?.pick_sequence === 'number' ? aLoc.pick_sequence : 1000;
          const seqB = typeof bLoc?.pick_sequence === 'number' ? bLoc.pick_sequence : 1000;
          if (seqA !== seqB) return seqA - seqB;
          const nameCmp = (aLoc?.name ?? '').localeCompare(bLoc?.name ?? '');
          if (nameCmp !== 0) return nameCmp;
          const slotCmp = compareLocationSlots(
            aInv?.location_slot || 'Unassigned',
            bInv?.location_slot || 'Unassigned',
          );
          if (slotCmp !== 0) return slotCmp;
          return (a.card_name_snapshot ?? '').localeCompare(b.card_name_snapshot ?? '');
        });
        const lineQty = Math.max(1, Math.floor(Number(line.quantity) || 1));
        for (const component of orderedComponents) {
          const compInv = component.component_item_id
            ? invMap.get(component.component_item_id)
            : undefined;
          const compLoc = compInv?.location_id ? locMap.get(compInv.location_id) : undefined;
          const componentQty = Math.max(1, Math.floor(Number(component.quantity) || 1)) * lineQty;
          rows.push({
            rowId: `${line.id}::lot::${component.id}`,
            orderId: order.id,
            externalOrderId: order.external_order_id,
            platform: order.platform,
            orderStatus: order.status,
            buyerName: order.buyer_name,
            orderedAt: order.ordered_at,
            inventoryItemId: component.component_item_id ?? null,
            sku: compInv?.sku ?? component.component_sku ?? line.sku,
            internalSku: compInv?.internal_sku ?? null,
            slotPosition:
              typeof compInv?.slot_position === 'number' ? compInv.slot_position : null,
            pickSequence:
              typeof compLoc?.pick_sequence === 'number' ? compLoc.pick_sequence : 1000,
            zone: compLoc?.zone ?? 'pick_face',
            title: component.card_name_snapshot || compInv?.title || line.title,
            category: compInv?.category ?? '',
            setName: component.set_name_snapshot || compInv?.set_name || '',
            condition: component.condition_snapshot || compInv?.condition || 'NM',
            finish: compInv?.finish ?? 'normal',
            language: compInv?.language ?? 'EN',
            quantity: componentQty,
            unitPrice:
              totalComponentCards > 0 && lineQty > 0
                ? Math.round(((line.unit_price * lineQty) / totalComponentCards) * 100) / 100
                : 0,
            locationName: compLoc?.name ?? component.location_name ?? 'Unassigned',
            locationSlot:
              compInv?.location_slot || component.location_slot || 'Unassigned',
            isLotComponent: true,
            parentLotId: line.inventory_item_id,
            parentLotTitle: inv.title ?? line.title,
          });
        }
        continue;
      }
    }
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
      if (parseChaosCode(a.locationSlot) && parseChaosCode(b.locationSlot)) {
        const chaosCmp = compareChaosLocations(a.locationSlot, b.locationSlot);
        if (chaosCmp !== 0) return chaosCmp;
        return a.externalOrderId.localeCompare(b.externalOrderId);
      }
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

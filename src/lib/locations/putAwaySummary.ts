import {compareChaosLocations} from '@/src/lib/locations/chaosAllocator';
import type {InventoryItem, ScanItem, StorageLocation} from '@/src/types/domain';

export interface PutAwayItemInput {
  id: string;
  inventoryItemId?: string | null;
  cardName: string;
  setName?: string | null;
  cardNumber?: string | null;
  finish?: string | null;
  condition?: string | null;
  quantity: number;
  imageUrl?: string | null;
  locationId?: string | null;
  locationCode?: string | null;
  binCurrentCount?: number | null;
  binCapacity?: number | null;
  scanIndex?: number | null;
}

export interface PutAwayLocationGroup {
  locationCode: string;
  locationId: string | null;
  isUnassigned: boolean;
  totalQty: number;
  itemCount: number;
  scanIndexRange: string | null;
  minScanIndex: number | null;
  maxScanIndex: number | null;
  firstCard: string | null;
  lastCard: string | null;
  binCurrentCount: number | null;
  binCapacity: number | null;
  isFull: boolean;
  items: PutAwayItemInput[];
}

export interface PutAwaySummaryResult {
  totalCards: number;
  locationCount: number;
  groups: PutAwayLocationGroup[];
}

function normalizeLocationCode(code?: string | null): {
  locationCode: string;
  isUnassigned: boolean;
} {
  const trimmed = (code ?? '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'unassigned') {
    return {locationCode: 'Unassigned', isUnassigned: true};
  }
  return {locationCode: trimmed, isUnassigned: false};
}

/**
 * Groups committed inventory/scan items by their assigned location code,
 * sorts groups in natural walk order via `compareChaosLocations` (with
 * `Unassigned` last), and computes per-bin totals, scan stack anchors,
 * and bin fill status.
 */
export function groupPutAwayByLocation(
  items: PutAwayItemInput[],
): PutAwayLocationGroup[] {
  const bucketMap = new Map<
    string,
    {
      locationCode: string;
      locationId: string | null;
      isUnassigned: boolean;
      items: PutAwayItemInput[];
    }
  >();

  for (const item of items) {
    const {locationCode, isUnassigned} = normalizeLocationCode(item.locationCode);
    const key = isUnassigned ? '__UNASSIGNED__' : locationCode;
    let bucket = bucketMap.get(key);
    if (!bucket) {
      bucket = {
        locationCode,
        locationId: item.locationId ?? null,
        isUnassigned,
        items: [],
      };
      bucketMap.set(key, bucket);
    } else if (!bucket.locationId && item.locationId) {
      bucket.locationId = item.locationId;
    }
    bucket.items.push(item);
  }

  const groups: PutAwayLocationGroup[] = [];

  for (const bucket of bucketMap.values()) {
    const orderedItems = bucket.items.slice().sort((a, b) => {
      if (a.scanIndex != null && b.scanIndex != null) {
        return a.scanIndex - b.scanIndex;
      }
      if (a.scanIndex != null) return -1;
      if (b.scanIndex != null) return 1;
      return 0;
    });

    let totalQty = 0;
    let minScan: number | null = null;
    let maxScan: number | null = null;
    let binCurrentCount: number | null = null;
    let binCapacity: number | null = null;

    for (const item of orderedItems) {
      totalQty += Math.max(0, item.quantity);
      if (typeof item.scanIndex === 'number' && Number.isFinite(item.scanIndex)) {
        minScan = minScan === null ? item.scanIndex : Math.min(minScan, item.scanIndex);
        maxScan = maxScan === null ? item.scanIndex : Math.max(maxScan, item.scanIndex);
      }
      if (
        typeof item.binCurrentCount === 'number' &&
        Number.isFinite(item.binCurrentCount)
      ) {
        binCurrentCount =
          binCurrentCount === null
            ? item.binCurrentCount
            : Math.max(binCurrentCount, item.binCurrentCount);
      }
      if (
        binCapacity === null &&
        typeof item.binCapacity === 'number' &&
        Number.isFinite(item.binCapacity) &&
        item.binCapacity > 0
      ) {
        binCapacity = item.binCapacity;
      }
    }

    const scanIndexRange =
      minScan !== null && maxScan !== null
        ? minScan === maxScan
          ? `#${minScan}`
          : `#${minScan}–#${maxScan}`
        : null;

    const firstCard = orderedItems[0]?.cardName ?? null;
    const lastCard = orderedItems[orderedItems.length - 1]?.cardName ?? null;
    const isFull =
      binCapacity !== null &&
      binCapacity > 0 &&
      binCurrentCount !== null &&
      binCurrentCount >= binCapacity;

    groups.push({
      locationCode: bucket.locationCode,
      locationId: bucket.locationId,
      isUnassigned: bucket.isUnassigned,
      totalQty,
      itemCount: orderedItems.length,
      scanIndexRange,
      minScanIndex: minScan,
      maxScanIndex: maxScan,
      firstCard,
      lastCard,
      binCurrentCount,
      binCapacity,
      isFull,
      items: orderedItems,
    });
  }

  groups.sort((a, b) => {
    if (a.isUnassigned !== b.isUnassigned) {
      return a.isUnassigned ? 1 : -1;
    }
    return compareChaosLocations(a.locationCode, b.locationCode);
  });

  return groups;
}

export function buildPutAwaySummary(
  items: PutAwayItemInput[],
): PutAwaySummaryResult {
  const groups = groupPutAwayByLocation(items);
  const totalCards = groups.reduce((sum, g) => sum + g.totalQty, 0);
  return {
    totalCards,
    locationCount: groups.length,
    groups,
  };
}

export function formatSingleCardPutAwayToastTitle(params: {
  cardName: string;
  locationCode?: string | null;
  binCurrentCount?: number | null;
  binCapacity?: number | null;
}): string {
  const {locationCode, isUnassigned} = normalizeLocationCode(params.locationCode);
  if (isUnassigned) {
    return `Added ${params.cardName} → Unassigned`;
  }
  if (
    typeof params.binCurrentCount === 'number' &&
    typeof params.binCapacity === 'number' &&
    params.binCapacity > 0
  ) {
    return `Added ${params.cardName} → ${locationCode} (${params.binCurrentCount} / ${params.binCapacity} cards)`;
  }
  return `Added ${params.cardName} → ${locationCode}`;
}

/**
 * Reconstructs `PutAwayItemInput[]` from persisted `ScanItem` rows (used by
 * Scan History to re-open a session's Put-Away Summary modal).
 */
export function buildPutAwayItemsFromScanItems(params: {
  scanItems: ScanItem[];
  inventoryItems: InventoryItem[];
  storageLocations: StorageLocation[];
}): PutAwayItemInput[] {
  const invById = new Map(params.inventoryItems.map((i) => [i.id, i]));
  const locById = new Map(params.storageLocations.map((l) => [l.id, l]));
  const committed = params.scanItems.filter((s) => s.status === 'committed');

  return committed.map((scanItem, idx) => {
    const payload =
      scanItem.raw_ai_payload && typeof scanItem.raw_ai_payload === 'object'
        ? (scanItem.raw_ai_payload as Record<string, unknown>)
        : {};
    const inv = scanItem.inventory_item_id
      ? invById.get(scanItem.inventory_item_id)
      : undefined;

    const payloadLocCode =
      typeof payload.location_code === 'string' ? payload.location_code : null;
    const payloadLocId =
      typeof payload.location_id === 'string' ? payload.location_id : null;
    const locationId = payloadLocId ?? inv?.location_id ?? null;
    const loc = locationId ? locById.get(locationId) : undefined;
    const locationCode = payloadLocCode ?? inv?.location_slot ?? null;

    const payloadBinCurrent =
      typeof payload.bin_current_count === 'number'
        ? payload.bin_current_count
        : null;
    const payloadBinCap =
      typeof payload.bin_capacity === 'number' ? payload.bin_capacity : null;
    const payloadScanIdx =
      typeof payload.scan_index === 'number' ? payload.scan_index : null;
    const payloadFinish =
      typeof payload.finish === 'string' ? payload.finish : null;
    const payloadQty =
      typeof payload.quantity === 'number' && payload.quantity > 0
        ? payload.quantity
        : 1;

    return {
      id: scanItem.id,
      inventoryItemId: scanItem.inventory_item_id,
      cardName: scanItem.card_name || scanItem.title,
      setName: scanItem.set_name,
      cardNumber: scanItem.collector_number || scanItem.card_number,
      finish: payloadFinish ?? inv?.finish ?? 'Regular',
      condition: scanItem.condition,
      quantity: payloadQty,
      imageUrl: scanItem.image_url ?? inv?.image_url ?? null,
      locationId,
      locationCode,
      binCurrentCount:
        payloadBinCurrent ?? loc?.current_slot_count ?? loc?.last_sequence_num ?? null,
      binCapacity: payloadBinCap ?? loc?.slot_capacity ?? loc?.max_capacity ?? null,
      scanIndex: payloadScanIdx ?? idx + 1,
    };
  });
}

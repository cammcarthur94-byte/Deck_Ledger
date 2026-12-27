import type {InventoryItem, StorageLocation, TenantWorkspace} from '@/src/types/domain';

export const DEFAULT_PRICE_VARIANCE_THRESHOLD = 0.4; // 40% confirmed threshold
export const DEFAULT_AGING_DAYS_THRESHOLD = 90; // 90+ days confirmed threshold

export interface PriceGuardWarning {
  itemId?: string;
  severity: 'low' | 'high';
  candidatePrice: number;
  siblingMedian: number;
  siblingCount: number;
  variancePct: number;
  direction: 'below' | 'above';
  message: string;
}

export interface AgingDeadStockItem {
  item: InventoryItem;
  daysInInventory: number;
  suggestedStepDown10: number;
  suggestedStepDown15: number;
}

export interface PublicBinderConfig {
  shopName: string;
  headline: string;
  contactNote: string;
  itemIds: string[];
  currency: string;
}

export interface TransferManifestItem {
  inventoryItemId: string;
  sku: string;
  title: string;
  setName: string;
  condition: string;
  quantity: number;
  fromLocationName: string;
  fromSlot: string;
  toLocationName: string;
  toSlot: string;
}

export interface TransferManifest {
  id: string;
  createdAt: string;
  label: string;
  fromLocationName: string;
  toLocationName: string;
  items: TransferManifestItem[];
}

function normalizeToken(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

/**
 * Groups matching copies of the same card across inventory by (game + set + collector number)
 * or fallback (game + normalized title) so Duplicate & Reprint Price Guard compares apples to apples.
 */
export function buildSiblingPriceKey(item: {
  category: string;
  title: string;
  set_name?: string | null;
  card_number?: string | null;
}): string {
  const cat = normalizeToken(item.category);
  const set = normalizeToken(item.set_name);
  const num = normalizeToken(item.card_number);
  if (set && num) {
    return `${cat}|${set}|${num}`;
  }
  return `${cat}|title:${normalizeToken(item.title)}`;
}

function median(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Checks whether a candidate price diverges >= threshold (default 40%) from sibling copies
 * of the same card in inventory or its own market reference price.
 */
export function evaluatePriceGuard(
  candidate: {
    id?: string;
    category: string;
    title: string;
    set_name?: string | null;
    card_number?: string | null;
    price: number;
    market_price?: number | null;
  },
  inventoryItems: InventoryItem[],
  threshold = DEFAULT_PRICE_VARIANCE_THRESHOLD,
): PriceGuardWarning | null {
  if (!Number.isFinite(candidate.price) || candidate.price <= 0) {
    return null;
  }

  const key = buildSiblingPriceKey(candidate);
  const siblingPrices = inventoryItems
    .filter(
      (inv) =>
        inv.id !== candidate.id &&
        inv.list_price > 0 &&
        buildSiblingPriceKey(inv) === key,
    )
    .map((inv) => inv.list_price);

  // Use sibling copies first; fall back to card's own market price if no sibling copies exist
  let referencePrice = 0;
  let siblingCount = siblingPrices.length;
  if (siblingPrices.length > 0) {
    referencePrice = median(siblingPrices);
  } else if (
    candidate.market_price !== null &&
    candidate.market_price !== undefined &&
    candidate.market_price > 0
  ) {
    referencePrice = candidate.market_price;
    siblingCount = 0;
  }

  if (referencePrice <= 0) {
    return null;
  }

  const diff = candidate.price - referencePrice;
  const ratio = Math.abs(diff) / referencePrice;
  if (ratio < threshold) {
    return null;
  }

  const variancePct = Math.round(ratio * 100);
  const direction: 'below' | 'above' = diff < 0 ? 'below' : 'above';
  const severity: 'low' | 'high' = ratio >= 0.65 ? 'high' : 'low';
  const refLabel =
    siblingCount > 0
      ? `${siblingCount} matching ${siblingCount === 1 ? 'copy' : 'copies'} (median $${referencePrice.toFixed(2)})`
      : `market value ($${referencePrice.toFixed(2)})`;

  return {
    itemId: candidate.id,
    severity,
    candidatePrice: Math.round(candidate.price * 100) / 100,
    siblingMedian: Math.round(referencePrice * 100) / 100,
    siblingCount,
    variancePct,
    direction,
    message: `Priced ${variancePct}% ${direction} ${refLabel}. Double-check decimal point or variant.`,
  };
}

export function scanCatalogPriceOutliers(
  inventoryItems: InventoryItem[],
  threshold = DEFAULT_PRICE_VARIANCE_THRESHOLD,
): Record<string, PriceGuardWarning> {
  const warnings: Record<string, PriceGuardWarning> = {};
  for (const item of inventoryItems) {
    const warn = evaluatePriceGuard(
      {
        id: item.id,
        category: item.category,
        title: item.title,
        set_name: item.set_name,
        card_number: item.card_number,
        price: item.list_price,
        market_price: item.market_price,
      },
      inventoryItems,
      threshold,
    );
    if (warn) {
      warnings[item.id] = warn;
    }
  }
  return warnings;
}

export function getDaysInInventory(item: {created_at: string}, nowMs = Date.now()): number {
  const createdMs = new Date(item.created_at).getTime();
  if (!Number.isFinite(createdMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((nowMs - createdMs) / 86_400_000));
}

export function findAgingDeadStock(
  inventoryItems: InventoryItem[],
  minDays = DEFAULT_AGING_DAYS_THRESHOLD,
  nowMs = Date.now(),
): AgingDeadStockItem[] {
  const results: AgingDeadStockItem[] = [];
  for (const item of inventoryItems) {
    if (item.quantity <= 0 || item.status === 'sold_out' || item.is_bulk) {
      continue;
    }
    const days = getDaysInInventory(item, nowMs);
    if (days >= minDays) {
      results.push({
        item,
        daysInInventory: days,
        suggestedStepDown10: Math.max(0.25, Math.round(item.list_price * 0.9 * 100) / 100),
        suggestedStepDown15: Math.max(0.25, Math.round(item.list_price * 0.85 * 100) / 100),
      });
    }
  }
  return results.sort((a, b) => b.daysInInventory - a.daysInInventory);
}

/**
 * Base64URL encoding/decoding safe for UTF-8 shop names & shareable Want-to-Sell binder URLs.
 */
export function encodeBinderConfig(config: PublicBinderConfig): string {
  const json = JSON.stringify(config);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBinderConfig(encoded: string): PublicBinderConfig | null {
  try {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((encoded.length + 3) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as Partial<PublicBinderConfig>;
    if (!parsed || typeof parsed.shopName !== 'string' || !Array.isArray(parsed.itemIds)) {
      return null;
    }
    return {
      shopName: parsed.shopName.slice(0, 80),
      headline: typeof parsed.headline === 'string' ? parsed.headline.slice(0, 140) : 'Available Singles',
      contactNote: typeof parsed.contactNote === 'string' ? parsed.contactNote.slice(0, 160) : '',
      itemIds: parsed.itemIds.filter((id): id is string => typeof id === 'string').slice(0, 200),
      currency: typeof parsed.currency === 'string' ? parsed.currency : 'CAD',
    };
  } catch {
    return null;
  }
}

export function buildPublicBinderUrl(config: PublicBinderConfig, origin: string): string {
  const token = encodeBinderConfig(config);
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/?binder=${encodeURIComponent(token)}`;
}

export function buildStorefrontEmbedCode(url: string, shopName: string): string {
  const safeTitle = shopName.replace(/["<>]/g, '');
  return `<iframe src="${url}" title="${safeTitle} — Available Singles" width="100%" height="680" style="border:1px solid #e2e8f0;border-radius:12px;" loading="lazy"></iframe>`;
}

/**
 * Explicit public allowlist for Share Trade Binder links.
 * Strips internal fields: cost_basis, purchase_cost, profit_margin,
 * location_id, location_slot, room_area, supplier, and private notes.
 */
export interface PublicBinderCardItem {
  id: string;
  title: string;
  category: string;
  set_name: string;
  card_number: string;
  rarity: string | null;
  finish: string;
  language: string;
  condition: string;
  year: number | null;
  quantity: number;
  image_url: string | null;
  list_price: number;
}

export function serializePublicBinderItems(
  items: InventoryItem[],
  config?: PublicBinderConfig,
): PublicBinderCardItem[] {
  const idSet =
    config && config.itemIds.length > 0 ? new Set(config.itemIds) : null;
  return items
    .filter(
      (item) =>
        item.status !== 'archived' &&
        item.quantity > 0 &&
        (!idSet || idSet.has(item.id)),
    )
    .map((item) => ({
      id: item.id,
      title: item.title,
      category: item.category,
      set_name: item.set_name,
      card_number: item.card_number,
      rarity: null,
      finish: item.finish,
      language: item.language ?? 'EN',
      condition: item.condition,
      year: null,
      quantity: item.quantity,
      image_url: item.image_url,
      list_price: item.list_price,
    }));
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) and RFC-4180 quotes CSV fields.
 */
export function escapeSafeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildTransferManifestCsv(manifest: TransferManifest): string {
  const header = [
    'Manifest ID',
    'Created At',
    'Transfer Label',
    'SKU',
    'Card Title',
    'Set',
    'Condition',
    'Qty',
    'From Location',
    'From Slot',
    'To Location',
    'To Slot',
  ];
  const rows = manifest.items.map((item) => [
    manifest.id,
    manifest.createdAt,
    manifest.label,
    item.sku,
    item.title,
    item.setName,
    item.condition,
    item.quantity,
    item.fromLocationName,
    item.fromSlot,
    item.toLocationName,
    item.toSlot,
  ]);
  return [header, ...rows].map((row) => row.map(escapeSafeCsvCell).join(',')).join('\n');
}

/**
 * Builds a complete, client-safe JSON snapshot of the shop's workspace (never contains encrypted marketplace secrets).
 */
export function buildWorkspaceJsonBackup(workspace: TenantWorkspace): string {
  const snapshot = {
    schemaVersion: 'deckledger-backup-v1',
    exportedAt: new Date().toISOString(),
    shop: {
      name: workspace.organization.name,
      slug: workspace.organization.slug,
      planTier: workspace.organization.plan_tier,
      baseCurrency: workspace.organization.base_currency ?? 'CAD',
      fxBufferPct: workspace.organization.fx_buffer_pct ?? 2.0,
      fxRates: workspace.organization.fx_rates_json ?? null,
    },
    counts: {
      inventoryItems: workspace.inventoryItems.length,
      storageLocations: workspace.storageLocations.length,
      marketplaceListings: workspace.marketplaceListings.length,
      orders: workspace.orders.length,
      priceRules: workspace.repricingRules.length,
    },
    storageLocations: workspace.storageLocations,
    inventoryItems: workspace.inventoryItems,
    marketplaceListings: workspace.marketplaceListings,
    orders: workspace.orders,
    orderItems: workspace.orderItems,
    platformFeeConfigs: workspace.platformFeeConfigs,
    repricingRules: workspace.repricingRules,
    listingTemplates: workspace.listingTemplates,
    activityLog: workspace.activityLog,
  };
  return JSON.stringify(snapshot, null, 2);
}

/**
 * Builds a spreadsheet-ready CSV export combining Inventory & Cost Basis, Storage Locations, and Orders History.
 */
export function buildWorkspaceCsvArchive(workspace: TenantWorkspace): string {
  const locMap = new Map<string, StorageLocation>(
    workspace.storageLocations.map((l) => [l.id, l]),
  );

  const lines: string[] = [];
  lines.push('SECTION: INVENTORY & COST BASIS');
  lines.push(
    [
      'SKU',
      'Game',
      'Card Name',
      'Set',
      'Card Number',
      'Condition',
      'Finish',
      'Quantity',
      'Cost Basis',
      'Market Price (USD)',
      'List Price',
      'Location',
      'Slot',
      'Status',
      'Days In Inventory',
      'Created At',
    ]
      .map(escapeSafeCsvCell)
      .join(','),
  );

  for (const item of workspace.inventoryItems) {
    const locName = item.location_id ? locMap.get(item.location_id)?.name ?? '' : '';
    lines.push(
      [
        item.sku,
        item.category,
        item.title,
        item.set_name,
        item.card_number,
        item.condition,
        item.finish,
        item.quantity,
        item.cost_basis.toFixed(2),
        item.market_price_usd != null
          ? item.market_price_usd.toFixed(2)
          : item.market_price != null
            ? item.market_price.toFixed(2)
            : '',
        item.list_price.toFixed(2),
        locName,
        item.location_slot ?? '',
        item.status,
        getDaysInInventory(item),
        item.created_at,
      ]
        .map(escapeSafeCsvCell)
        .join(','),
    );
  }

  lines.push('');
  lines.push('SECTION: STORAGE LOCATIONS');
  lines.push(
    ['Name', 'Zone', 'Prefix', 'Next Sequence', 'Max Capacity', 'Overflow Prefix']
      .map(escapeSafeCsvCell)
      .join(','),
  );
  for (const loc of workspace.storageLocations) {
    lines.push(
      [
        loc.name,
        loc.zone,
        loc.prefix,
        loc.last_sequence_num,
        loc.max_capacity,
        loc.next_prefix ?? '',
      ]
        .map(escapeSafeCsvCell)
        .join(','),
    );
  }

  lines.push('');
  lines.push('SECTION: ORDERS & SALES HISTORY');
  lines.push(
    ['Order ID', 'Channel', 'Buyer', 'Status', 'Subtotal', 'Fees', 'Total', 'Ordered At']
      .map(escapeSafeCsvCell)
      .join(','),
  );
  for (const ord of workspace.orders) {
    lines.push(
      [
        ord.external_order_id,
        ord.platform,
        ord.buyer_name,
        ord.status,
        ord.subtotal.toFixed(2),
        ord.fee_amount.toFixed(2),
        ord.total_amount.toFixed(2),
        ord.ordered_at,
      ]
        .map(escapeSafeCsvCell)
        .join(','),
    );
  }

  return lines.join('\n');
}

export function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

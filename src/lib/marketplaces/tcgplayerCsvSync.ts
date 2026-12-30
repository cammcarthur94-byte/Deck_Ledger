import {serializeCsv} from '@/src/lib/exports/marketplaceCsv';
import {generateTrackingExportBatchId} from '@/src/lib/orders/trackingConfirmation';
import {resolveOrderShippingFields} from '@/src/lib/orders/shippingCost';
import type {InventoryItem, Order, OrderItem} from '@/src/types/domain';

export interface TcgplayerSkuMatchInput {
  tcgplayerId?: string | null;
  sku?: string | null;
  game?: string | null;
  setName?: string | null;
  collectorNumber?: string | null;
  condition?: string | null;
  finish?: string | null;
  title?: string | null;
}

export type TcgplayerSkuMatchStatus = 'matched' | 'needs_sku_match' | 'ambiguous';

export interface TcgplayerSkuMatchResult {
  status: TcgplayerSkuMatchStatus;
  matchMethod: 'tcgplayer_id' | 'normalized_attributes' | 'none';
  matchedItem: InventoryItem | null;
  candidateItems: InventoryItem[];
  reason: string;
}

export interface TcgplayerUnmatchedLineItem {
  rowKey: string;
  orderNumber: string;
  tcgplayerId: string | null;
  sku: string;
  productName: string;
  game: string;
  setName: string;
  collectorNumber: string;
  condition: string;
  finish: string;
  quantity: number;
  unitPrice: number;
  status: 'needs_sku_match' | 'ambiguous';
  candidateIds: string[];
}

export interface ParsedTcgplayerOrderLine {
  tcgplayerId: string | null;
  sku: string;
  productName: string;
  game: string;
  setName: string;
  collectorNumber: string;
  condition: string;
  finish: string;
  quantity: number;
  unitPrice: number;
  match: TcgplayerSkuMatchResult;
}

export interface ParsedTcgplayerOrder {
  orderNumber: string;
  buyerName: string;
  shippingAddress: string;
  shippingMethod: string;
  productWeightOz: number | null;
  valueOfProducts: number;
  shippingAmount: number;
  totalAmount: number;
  trackingNumber: string | null;
  carrier: string | null;
  orderedAt: string;
  isDuplicate: boolean;
  requiresTracking: boolean;
  requiresSignature: boolean;
  lines: ParsedTcgplayerOrderLine[];
}

export interface TcgplayerOrderCsvParseResult {
  totalOrders: number;
  newOrders: number;
  duplicateOrders: number;
  orders: ParsedTcgplayerOrder[];
  unmatchedItems: TcgplayerUnmatchedLineItem[];
  warnings: string[];
}

export interface TcgplayerTrackingExportResult {
  filename: string;
  csvText: string;
  exportedCount: number;
  trackingExportBatchId: string;
  untrackedOver50Warnings: Array<{
    orderNumber: string;
    valueOfProducts: number;
  }>;
}

export interface TcgplayerStagedPricingExportResult {
  filename: string;
  csvText: string;
  exportedCount: number;
  duplicateIds: string[];
  skippedMissingIdItems: InventoryItem[];
  invalidPriceItems: Array<{item: InventoryItem; price: number}>;
  invalidDeltaItems: Array<{item: InventoryItem; delta: number}>;
  canDownload: boolean;
  summary: string;
}

export function extractInventoryTcgplayerId(item: InventoryItem): string | null {
  if (item.tcgplayer_id && item.tcgplayer_id.trim()) {
    return item.tcgplayer_id.trim();
  }
  const match = item.notes?.match(/TCGPLAYER[:#\s-]*(\d+)/i);
  return match?.[1] ?? null;
}

export function normalizeTcgGame(raw: string | null | undefined): string {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('pok')) return 'pokemon';
  if (s === 'mtg' || s.includes('magic')) return 'magic';
  if (s.includes('yugi') || s.includes('yu-gi')) return 'yugioh';
  if (s.includes('lorcana')) return 'lorcana';
  if (s.includes('one piece')) return 'one_piece';
  if (s.includes('flesh and blood') || s === 'fab') return 'fab';
  if (s.includes('digimon')) return 'digimon';
  if (s.includes('dragon ball')) return 'dbs';
  if (s.includes('star wars')) return 'swu';
  return s.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

export function normalizeSetName(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeCollectorNumber(raw: string | null | undefined): string {
  const s = (raw ?? '').trim().replace(/^#/, '');
  if (!s) return '';
  const left = s.split('/')[0].trim();
  if (/^\d+$/.test(left)) {
    return String(Number.parseInt(left, 10));
  }
  return left.toLowerCase().replace(/^0+(?=\d)/, '');
}

export function normalizeCardCondition(raw: string | null | undefined): string {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return 'nm';
  if (s === 'nm' || s.includes('near mint') || s === 'mint') return 'nm';
  if (s === 'lp' || s.includes('lightly played')) return 'lp';
  if (s === 'mp' || s.includes('moderately played')) return 'mp';
  if (s === 'hp' || s.includes('heavily played')) return 'hp';
  if (s === 'dmg' || s.includes('damaged')) return 'dmg';
  if (s.includes('graded')) return 'graded';
  return s;
}

export function normalizeCardFinish(raw: string | null | undefined): string {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s || s === 'normal' || s === 'regular' || s === 'non-foil' || s === 'unlimited') {
    return 'normal';
  }
  if (s.includes('reverse')) return 'reverse_holo';
  if (s.includes('etched')) return 'etched';
  if (s.includes('foil') || s.includes('holo') || s.includes('1st edition')) return 'foil';
  return s;
}

/**
 * Matches a TCGplayer CSV row to DeckLedger inventory in priority order:
 * 1. Exact match on tcgplayer_id
 * 2. Exact normalized match on game + set_name + collector_number + condition + finish
 * 3. Flags unmatched or ambiguous rows for manual SKU linking
 */
export function matchTcgplayerSku(
  input: TcgplayerSkuMatchInput,
  inventoryItems: InventoryItem[],
): TcgplayerSkuMatchResult {
  const targetId = input.tcgplayerId?.trim() || null;
  if (targetId) {
    const idMatches = inventoryItems.filter(
      (item) => extractInventoryTcgplayerId(item) === targetId,
    );
    if (idMatches.length === 1) {
      return {
        status: 'matched',
        matchMethod: 'tcgplayer_id',
        matchedItem: idMatches[0],
        candidateItems: idMatches,
        reason: `Exact TCGplayer ID match (${targetId}).`,
      };
    }
    if (idMatches.length > 1) {
      return {
        status: 'ambiguous',
        matchMethod: 'tcgplayer_id',
        matchedItem: null,
        candidateItems: idMatches,
        reason: `Multiple inventory items share TCGplayer ID ${targetId}.`,
      };
    }
  }

  const targetGame = normalizeTcgGame(input.game);
  const targetSet = normalizeSetName(input.setName);
  const targetNum = normalizeCollectorNumber(input.collectorNumber);
  const targetCond = normalizeCardCondition(input.condition);
  const targetFinish = normalizeCardFinish(input.finish);

  if (targetGame && targetSet && targetNum) {
    const attrMatches = inventoryItems.filter((item) => {
      return (
        normalizeTcgGame(item.category) === targetGame &&
        normalizeSetName(item.set_name) === targetSet &&
        normalizeCollectorNumber(item.card_number) === targetNum &&
        normalizeCardCondition(item.condition) === targetCond &&
        normalizeCardFinish(item.finish) === targetFinish
      );
    });

    if (attrMatches.length === 1) {
      return {
        status: 'matched',
        matchMethod: 'normalized_attributes',
        matchedItem: attrMatches[0],
        candidateItems: attrMatches,
        reason: 'Matched by game, set, collector number, condition, and finish.',
      };
    }
    if (attrMatches.length > 1) {
      return {
        status: 'ambiguous',
        matchMethod: 'normalized_attributes',
        matchedItem: null,
        candidateItems: attrMatches,
        reason: `Found ${attrMatches.length} matching inventory rows for ${input.setName} #${input.collectorNumber}.`,
      };
    }
  }

  return {
    status: 'needs_sku_match',
    matchMethod: 'none',
    matchedItem: null,
    candidateItems: [],
    reason: 'No matching inventory card found; manual SKU link required.',
  };
}

function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      row.push(cell.trim());
      if (row.some((c) => c !== '')) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) {
      rows.push(row);
    }
  }
  return rows;
}

const TCGPLAYER_ORDER_COLUMN_ALIASES: Record<string, string[]> = {
  orderNumber: ['order #', 'order number', 'ordernumber', 'order id'],
  firstName: ['firstname', 'first name'],
  lastName: ['lastname', 'last name'],
  buyerName: ['buyer name', 'buyer', 'recipient', 'customer name'],
  address1: ['address1', 'address 1', 'street', 'shipping address'],
  address2: ['address2', 'address 2'],
  city: ['city'],
  state: ['state', 'province'],
  postalCode: ['postalcode', 'postal code', 'zip', 'zip code'],
  country: ['country'],
  productWeight: ['product weight', 'weight (oz)', 'weight'],
  valueOfProducts: ['value of products', 'product value', 'subtotal', 'item total'],
  shippingAmount: ['shipping', 'shipping amount', 'shipping paid'],
  shippingMethod: ['shipping method', 'service'],
  trackingNumber: ['tracking #', 'tracking number', 'tracking'],
  carrier: ['carrier', 'shipping carrier'],
  orderDate: ['order date', 'date', 'ordered at'],
  tcgplayerId: ['tcgplayer id', 'tcgplayer_id', 'product id'],
  sku: ['sku', 'seller sku'],
  productName: ['product name', 'card name', 'title', 'name'],
  game: ['product line', 'game', 'category'],
  setName: ['set name', 'set', 'expansion'],
  collectorNumber: ['number', 'card number', 'collector number'],
  condition: ['condition'],
  finish: ['finish', 'printing', 'foil'],
  quantity: ['quantity', 'qty', 'item quantity'],
  unitPrice: ['unit price', 'price', 'item price'],
};

function buildColumnMapper(headers: string[]): Record<string, number> {
  const normalizedHeaders = headers.map((h) => h.trim().toLowerCase());
  const map: Record<string, number> = {};
  for (const [key, aliases] of Object.entries(TCGPLAYER_ORDER_COLUMN_ALIASES)) {
    const idx = normalizedHeaders.findIndex((h) => aliases.includes(h));
    if (idx !== -1) {
      map[key] = idx;
    }
  }
  return map;
}

function parseMoney(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[$,\s]/g, '');
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/**
 * Parses a TCGplayer "Export Shipping" CSV (with optional line-item columns)
 * and classifies orders as new vs duplicate by Order Number.
 */
export function parseTcgplayerOrderCsv(
  csvText: string,
  inventoryItems: InventoryItem[],
  existingOrders: Order[],
): TcgplayerOrderCsvParseResult {
  const matrix = parseCsvMatrix(csvText.replace(/^\uFEFF/, ''));
  if (matrix.length < 2) {
    return {
      totalOrders: 0,
      newOrders: 0,
      duplicateOrders: 0,
      orders: [],
      unmatchedItems: [],
      warnings: ['CSV file is empty or missing data rows.'],
    };
  }

  const colMap = buildColumnMapper(matrix[0]);
  const warnings: string[] = [];
  if (colMap.orderNumber === undefined) {
    return {
      totalOrders: 0,
      newOrders: 0,
      duplicateOrders: 0,
      orders: [],
      unmatchedItems: [],
      warnings: ['Missing required "Order #" or "Order Number" column.'],
    };
  }

  const existingOrderNumbers = new Set(
    existingOrders.map((o) => o.external_order_id.trim().toUpperCase()),
  );

  const grouped = new Map<string, ParsedTcgplayerOrder>();
  const unmatchedItems: TcgplayerUnmatchedLineItem[] = [];

  for (let r = 1; r < matrix.length; r += 1) {
    const row = matrix[r];
    const get = (k: string): string =>
      colMap[k] !== undefined ? (row[colMap[k]] ?? '').trim() : '';

    const orderNumber = get('orderNumber');
    if (!orderNumber) continue;

    const firstName = get('firstName');
    const lastName = get('lastName');
    const buyerName =
      get('buyerName') || [firstName, lastName].filter(Boolean).join(' ') || 'TCGplayer Buyer';
    const shippingAddress = [
      get('address1'),
      get('address2'),
      [get('city'), get('state'), get('postalCode')].filter(Boolean).join(', '),
      get('country'),
    ]
      .filter(Boolean)
      .join(' · ');

    const rawWeight = get('productWeight');
    const parsedWeight = rawWeight ? Number.parseFloat(rawWeight) : NaN;
    const productWeightOz = Number.isFinite(parsedWeight) ? parsedWeight : null;

    const valueOfProducts = parseMoney(get('valueOfProducts'));
    const shippingAmount = parseMoney(get('shippingAmount'));
    const trackingNumber = get('trackingNumber') || null;
    const carrier = get('carrier') || null;
    const shippingMethod = get('shippingMethod') || 'Standard';
    const rawDate = get('orderDate');
    const parsedDateMs = rawDate ? Date.parse(rawDate) : NaN;
    const orderedAt = Number.isFinite(parsedDateMs)
      ? new Date(parsedDateMs).toISOString()
      : new Date().toISOString();

    const tcgplayerId = get('tcgplayerId') || null;
    const sku = get('sku');
    const productName = get('productName') || sku || 'TCGplayer Item';
    const game = get('game');
    const setName = get('setName');
    const collectorNumber = get('collectorNumber');
    const condition = get('condition') || 'NM';
    const finish = get('finish') || 'Normal';
    const qty = Math.max(1, Number.parseInt(get('quantity') || '1', 10) || 1);
    const unitPrice = parseMoney(get('unitPrice')) || valueOfProducts;

    const isDuplicate = existingOrderNumbers.has(orderNumber.trim().toUpperCase());

    let orderObj = grouped.get(orderNumber);
    if (!orderObj) {
      orderObj = {
        orderNumber,
        buyerName,
        shippingAddress,
        shippingMethod,
        productWeightOz,
        valueOfProducts,
        shippingAmount,
        totalAmount: Math.round((valueOfProducts + shippingAmount) * 100) / 100,
        trackingNumber,
        carrier,
        orderedAt,
        isDuplicate,
        requiresTracking: valueOfProducts > 49.99,
        requiresSignature: valueOfProducts > 250,
        lines: [],
      };
      grouped.set(orderNumber, orderObj);
    }

    const hasLineInfo = Boolean(tcgplayerId || sku || get('productName'));
    if (hasLineInfo) {
      const match = matchTcgplayerSku(
        {
          tcgplayerId,
          sku,
          game,
          setName,
          collectorNumber,
          condition,
          finish,
          title: productName,
        },
        inventoryItems,
      );

      orderObj.lines.push({
        tcgplayerId,
        sku: sku || match.matchedItem?.sku || tcgplayerId || `TCG-${orderNumber}-${r}`,
        productName,
        game,
        setName,
        collectorNumber,
        condition,
        finish,
        quantity: qty,
        unitPrice,
        match,
      });

      if (!isDuplicate && match.status !== 'matched') {
        unmatchedItems.push({
          rowKey: `${orderNumber}:${r}`,
          orderNumber,
          tcgplayerId,
          sku: sku || tcgplayerId || '',
          productName,
          game,
          setName,
          collectorNumber,
          condition,
          finish,
          quantity: qty,
          unitPrice,
          status: match.status,
          candidateIds: match.candidateItems.map((c) => c.id),
        });
      }
    }
  }

  const orders = Array.from(grouped.values());
  const duplicateOrders = orders.filter((o) => o.isDuplicate).length;
  const newOrders = orders.length - duplicateOrders;

  return {
    totalOrders: orders.length,
    newOrders,
    duplicateOrders,
    orders,
    unmatchedItems,
    warnings,
  };
}

/**
 * Commits non-duplicate TCGplayer orders idempotently and deducts matched inventory stock.
 */
export function buildTcgplayerOrderImportDiff(params: {
  orgId: string;
  parsed: TcgplayerOrderCsvParseResult;
  inventoryItems: InventoryItem[];
  existingOrders: Order[];
  feePercent?: number;
  feeFixed?: number;
}): {
  newOrders: Order[];
  newOrderItems: OrderItem[];
  updatedInventoryItems: InventoryItem[];
  skippedDuplicates: number;
} {
  const existingSet = new Set(
    params.existingOrders.map((o) => o.external_order_id.trim().toUpperCase()),
  );
  const invMap = new Map(params.inventoryItems.map((i) => [i.id, {...i}]));
  const updatedInvIds = new Set<string>();
  const newOrders: Order[] = [];
  const newOrderItems: OrderItem[] = [];
  let skippedDuplicates = 0;

  const feePct = params.feePercent ?? 10.25;
  const feeFix = params.feeFixed ?? 0.3;
  const now = new Date().toISOString();

  for (const ord of params.parsed.orders) {
    const key = ord.orderNumber.trim().toUpperCase();
    if (ord.isDuplicate || existingSet.has(key)) {
      skippedDuplicates += 1;
      continue;
    }
    existingSet.add(key);

    const orderId = crypto.randomUUID();
    const subtotal =
      ord.valueOfProducts > 0
        ? ord.valueOfProducts
        : ord.lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
    const feeAmount = Math.round((subtotal * (feePct / 100) + feeFix) * 100) / 100;
    const itemCount = ord.lines.reduce((s, l) => s + Math.max(1, l.quantity), 0);
    const shippingFields = resolveOrderShippingFields({
      platform: 'tcgplayer',
      shippingCharged: ord.shippingAmount,
      subtotal,
      itemCount,
      currency: 'USD',
    });

    newOrders.push({
      id: orderId,
      org_id: params.orgId,
      platform: 'tcgplayer',
      external_order_id: ord.orderNumber,
      buyer_name: ord.buyerName,
      status: ord.trackingNumber ? 'shipped' : 'paid',
      subtotal,
      shipping_amount: ord.shippingAmount,
      shipping_charged: shippingFields.shipping_charged,
      shipping_cost: shippingFields.shipping_cost,
      shipping_currency: shippingFields.shipping_currency,
      shipping_cost_source: shippingFields.shipping_cost_source,
      fee_amount: feeAmount,
      total_amount: Math.round((subtotal + ord.shippingAmount) * 100) / 100,
      product_weight_oz: ord.productWeightOz,
      value_of_products: subtotal,
      tracking_number: ord.trackingNumber,
      carrier: ord.carrier,
      shipping_address: ord.shippingAddress,
      import_meta: {
        source: 'tcgplayer_export_shipping_csv',
        shippingMethod: ord.shippingMethod,
        requiresTracking: ord.requiresTracking,
        requiresSignature: ord.requiresSignature,
      },
      ordered_at: ord.orderedAt,
      created_at: now,
      updated_at: now,
    });

    for (const line of ord.lines) {
      const matched = line.match.matchedItem;
      if (matched) {
        const inv = invMap.get(matched.id);
        if (inv) {
          const nextQty = Math.max(0, inv.quantity - line.quantity);
          inv.quantity = nextQty;
          if (nextQty === 0) {
            inv.status = 'sold_out';
          }
          inv.updated_at = now;
          updatedInvIds.add(inv.id);
        }
      }

      newOrderItems.push({
        id: crypto.randomUUID(),
        org_id: params.orgId,
        order_id: orderId,
        inventory_item_id: matched?.id ?? null,
        sku: matched?.sku ?? line.sku,
        title: matched?.title ?? line.productName,
        quantity: line.quantity,
        unit_price: line.unitPrice,
        created_at: now,
      });
    }
  }

  return {
    newOrders,
    newOrderItems,
    updatedInventoryItems: Array.from(updatedInvIds)
      .map((id) => invMap.get(id))
      .filter((x): x is InventoryItem => Boolean(x)),
    skippedDuplicates,
  };
}

/**
 * Exports a TCGplayer "Orders -> Import Tracking" CSV.
 * For untracked orders, outputs "Shipped" plus the carrier name when available.
 * Warns when any order over $49.99 is missing a tracking number.
 */
export function exportTcgplayerTrackingCsv(
  orders: Order[],
  options?: {batchId?: string},
): TcgplayerTrackingExportResult {
  const trackingExportBatchId = options?.batchId?.trim() || generateTrackingExportBatchId();
  const headers = ['Order Number', 'Tracking Number'];
  const untrackedOver50Warnings: Array<{orderNumber: string; valueOfProducts: number}> = [];
  const rows: Array<Array<string>> = [];

  for (const order of orders) {
    const tracking = order.tracking_number?.trim() ?? '';
    const carrier = order.carrier?.trim() ?? '';
    const value = order.value_of_products ?? order.subtotal;

    if (!tracking && value > 49.99) {
      untrackedOver50Warnings.push({
        orderNumber: order.external_order_id,
        valueOfProducts: value,
      });
    }

    const trackingCell = tracking
      ? tracking
      : carrier
        ? `Shipped - ${carrier}`
        : 'Shipped';

    rows.push([order.external_order_id, trackingCell]);
  }

  return {
    filename: `deckledger-tcgplayer-tracking-${new Date().toISOString().slice(0, 10)}.csv`,
    csvText: serializeCsv(headers, rows),
    exportedCount: rows.length,
    trackingExportBatchId,
    untrackedOver50Warnings,
  };
}

/**
 * Exports a TCGplayer "Pricing -> Import to Staged" CSV keyed by TCGplayer ID.
 * Validates:
 * - Excludes rows missing TCGplayer ID
 * - Prevents duplicate TCGplayer IDs
 * - Rejects prices < $0.01 and non-integer Add to Quantity deltas
 */
export function exportTcgplayerStagedPricingCsv(
  items: InventoryItem[],
  options?: {
    quantityDeltas?: Record<string, number>;
  },
): TcgplayerStagedPricingExportResult {
  const headers = ['TCGplayer ID', 'Add to Quantity', 'TCG Marketplace Price'];
  const skippedMissingIdItems: InventoryItem[] = [];
  const invalidPriceItems: Array<{item: InventoryItem; price: number}> = [];
  const invalidDeltaItems: Array<{item: InventoryItem; delta: number}> = [];
  const seenIds = new Set<string>();
  const duplicateIdSet = new Set<string>();
  const rows: Array<Array<string | number>> = [];

  for (const item of items) {
    const tcgId = extractInventoryTcgplayerId(item);
    if (!tcgId) {
      skippedMissingIdItems.push(item);
      continue;
    }

    if (seenIds.has(tcgId)) {
      duplicateIdSet.add(tcgId);
      continue;
    }
    seenIds.add(tcgId);

    const delta = options?.quantityDeltas?.[item.id] ?? 0;
    if (!Number.isInteger(delta)) {
      invalidDeltaItems.push({item, delta});
      continue;
    }

    const price = item.list_price > 0 ? item.list_price : (item.market_price ?? 0);
    if (!Number.isFinite(price) || price < 0.01) {
      invalidPriceItems.push({item, price});
      continue;
    }

    rows.push([tcgId, delta, price.toFixed(2)]);
  }

  const duplicateIds = Array.from(duplicateIdSet);
  const canDownload =
    rows.length > 0 &&
    duplicateIds.length === 0 &&
    invalidPriceItems.length === 0 &&
    invalidDeltaItems.length === 0;

  const summary = `Exported ${rows.length} row${rows.length === 1 ? '' : 's'} — ${duplicateIds.length} duplicate ID${duplicateIds.length === 1 ? '' : 's'}, ${skippedMissingIdItems.length} skipped (missing TCGplayer ID)`;

  return {
    filename: `deckledger-tcgplayer-staged-pricing-${new Date().toISOString().slice(0, 10)}.csv`,
    csvText: serializeCsv(headers, rows),
    exportedCount: rows.length,
    duplicateIds,
    skippedMissingIdItems,
    invalidPriceItems,
    invalidDeltaItems,
    canDownload,
    summary,
  };
}

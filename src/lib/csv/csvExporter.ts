import {getOrgCurrencyContext} from '@/src/lib/currency';
import {
  exportTcgplayerMassUpdateCsv,
} from '@/src/lib/exports/marketplaceCsv';
import {
  mapDeckLedgerConditionToManaPoolManaBox,
  sanitizeCsvExportCell,
} from '@/src/lib/inventory/csvImporter';
import {buildCardmarketInventoryCsv} from '@/src/lib/marketplaces/csvExport';
import {getSupabaseClient} from '@/src/lib/supabaseClient';
import type {
  InventoryItem,
  Order,
  OrderItem,
  ScanItem,
  ScanSession,
  SiftBin,
  StorageLocation,
  TenantWorkspace,
} from '@/src/types/domain';

export type CsvExportDatasetId =
  | 'inventory'
  | 'scans'
  | 'sales'
  | 'locations'
  | 'marketplace';

export type MarketplaceExportTarget =
  | 'tcgplayer'
  | 'mana_pool'
  | 'mana_pool_manabox'
  | 'cardmarket'
  | 'shopify';

export interface CsvExportFilters {
  dateFrom?: string;
  dateTo?: string;
  game?: string;
  locationId?: string;
  status?: string;
  marketplaceTarget?: MarketplaceExportTarget;
  includeBom?: boolean;
}

export interface CsvExportOutput {
  filename: string;
  csvText: string;
  rowCount: number;
  warnings: string[];
  datasetLabel: string;
}

const SUPABASE_PAGE_SIZE = 1000;

function withOptionalBom(csv: string, includeBom: boolean): string {
  const cleaned = csv.replace(/^\uFEFF/, '');
  return includeBom ? `\uFEFF${cleaned}` : cleaned;
}

function buildCsvLines(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  return [
    headers.map((h) => sanitizeCsvExportCell(h)).join(','),
    ...rows.map((row) => row.map((cell) => sanitizeCsvExportCell(cell)).join(',')),
  ].join('\r\n');
}

function inDateRange(iso: string | null | undefined, from?: string, to?: string): boolean {
  if (!iso) return !from && !to;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return !from && !to;
  if (from) {
    const fromTs = Date.parse(`${from}T00:00:00.000Z`);
    if (Number.isFinite(fromTs) && ts < fromTs) return false;
  }
  if (to) {
    const toTs = Date.parse(`${to}T23:59:59.999Z`);
    if (Number.isFinite(toTs) && ts > toTs) return false;
  }
  return true;
}

export const CSV_INVENTORY_COLUMNS =
  'id,org_id,sku,internal_sku,slot_position,category,title,set_name,card_number,condition,finish,language,grading_company,grade_value,quantity,is_bulk,cost_basis,purchase_cost,market_price,market_price_usd,source_currency,list_price,location_id,location_slot,status,notes,tcgplayer_id,created_at,updated_at';
export const CSV_STORAGE_LOCATION_COLUMNS =
  'id,org_id,name,zone,pick_sequence,slot_capacity,current_slot_count,prefix,last_sequence_num,max_capacity,next_prefix,is_active,created_at,updated_at';
export const CSV_SCAN_ITEMS_COLUMNS =
  'id,org_id,session_id,batch_id,inventory_item_id,assigned_bin_id,category,title,set_name,card_number,condition,confidence,estimated_price,status,diagnostic_reason,event_fingerprint,raw_ai_payload,created_at,updated_at';
export const CSV_SCAN_SESSIONS_COLUMNS =
  'id,org_id,created_by,source,status,total_scanned,confirmed_count,needs_review_count,sift_rule_set_id,notes,created_at,updated_at';
export const CSV_SIFT_BINS_COLUMNS =
  'id,org_id,rule_set_id,name,color,sort_order,target_location_id,created_at,updated_at';
export const CSV_ORDERS_COLUMNS =
  'id,org_id,platform,external_order_id,buyer_name,status,subtotal,shipping_amount,shipping_charged,shipping_cost,shipping_currency,shipping_cost_source,platform_fees,fee_amount,total_amount,net_payout,tracking_number,carrier,shipping_address,ordered_at,created_at,updated_at';
export const CSV_ORDER_ITEMS_COLUMNS =
  'id,org_id,order_id,inventory_item_id,sku,title,quantity,unit_price,created_at';

export interface KeysetCursor {
  createdAt?: string;
  id: string;
}

export async function fetchKeysetPaginated<T extends {id: string; created_at?: string}>(
  queryFactory: (cursor: KeysetCursor | null, limit: number) => PromiseLike<{
    data: T[] | null;
    error: {message: string} | null;
  }>,
  pageSize: number = SUPABASE_PAGE_SIZE,
): Promise<T[]> {
  const all: T[] = [];
  let cursor: KeysetCursor | null = null;
  const seenIds = new Set<string>();

  while (true) {
    const {data, error} = await queryFactory(cursor, pageSize);
    if (error) {
      throw new Error(error.message);
    }
    const page = data ?? [];
    for (const row of page) {
      if (!seenIds.has(row.id)) {
        seenIds.add(row.id);
        all.push(row);
      }
    }
    if (page.length < pageSize) {
      break;
    }
    const last = page[page.length - 1];
    if (!last || !last.id) {
      break;
    }
    cursor = {
      createdAt: last.created_at,
      id: last.id,
    };
  }
  return all;
}

function formatShopifyHandle(item: InventoryItem): string {
  const base = `${item.title}-${item.set_name}-${item.card_number}-${item.sku}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base.slice(0, 120) || item.id;
}

export function buildShopifyProductsCsv(items: InventoryItem[]): string {
  const headers = [
    'Handle',
    'Title',
    'Body (HTML)',
    'Vendor',
    'Product Category',
    'Type',
    'Tags',
    'Published',
    'Option1 Name',
    'Option1 Value',
    'Variant SKU',
    'Variant Grams',
    'Variant Inventory Tracker',
    'Variant Inventory Qty',
    'Variant Inventory Policy',
    'Variant Fulfillment Service',
    'Variant Price',
    'Variant Requires Shipping',
    'Variant Taxable',
    'Status',
  ];

  const activeItems = items.filter((i) => !i.deleted_at && i.quantity > 0);
  const rows = activeItems.map((item) => {
    const price = item.list_price > 0 ? item.list_price : (item.market_price ?? 0.99);
    const title = [item.title, item.set_name ? `(${item.set_name})` : '', item.card_number]
      .filter(Boolean)
      .join(' ');
    const tags = [item.category, item.set_name, item.finish, item.condition]
      .filter(Boolean)
      .join(', ');
    return [
      formatShopifyHandle(item),
      title,
      `${item.category} · ${item.set_name} #${item.card_number} · ${item.condition} · ${item.finish}`,
      item.category,
      'Arts & Entertainment > Hobbies & Creative Arts > Collectibles > Collectible Trading Cards',
      'Trading Card Singles',
      tags,
      'TRUE',
      'Condition',
      item.condition || 'Near Mint',
      item.sku,
      10,
      'shopify',
      item.quantity,
      'deny',
      'manual',
      Math.max(0.01, price).toFixed(2),
      'TRUE',
      'TRUE',
      item.status === 'archived' ? 'archived' : 'active',
    ];
  });

  return buildCsvLines(headers, rows);
}

export function buildManaPoolNativeCsv(items: InventoryItem[]): string {
  const headers = [
    'TCGPlayer Id',
    'Total Quantity',
    'TCG Marketplace Price',
    'My Store Price',
    'Name',
    'Set',
    'Collector Number',
    'Condition',
    'Finish',
    'Language',
  ];
  const activeItems = items.filter((i) => !i.deleted_at && i.quantity > 0);
  const rows = activeItems.map((item) => {
    const storePrice = Math.max(
      0.01,
      item.list_price > 0 ? item.list_price : (item.market_price ?? 0.5),
    ).toFixed(2);
    const marketPrice = Math.max(
      0.01,
      item.market_price && item.market_price > 0 ? item.market_price : Number(storePrice),
    ).toFixed(2);
    return [
      item.tcgplayer_id ?? '',
      item.quantity,
      marketPrice,
      storePrice,
      item.title,
      item.set_name,
      item.card_number,
      item.condition || 'Near Mint',
      item.finish || 'Normal',
      item.language || 'English',
    ];
  });
  return buildCsvLines(headers, rows);
}

export function buildManaPoolManaBoxCsv(items: InventoryItem[]): string {
  const headers = [
    'Name',
    'Set code',
    'Set name',
    'Collector number',
    'Foil',
    'Rarity',
    'Quantity',
    'ManaBox ID',
    'Scryfall ID',
    'Purchase price',
    'Misprint',
    'Altered',
    'Condition',
    'Language',
    'Purchase price currency',
  ];
  const activeItems = items.filter((i) => !i.deleted_at && i.quantity > 0);
  const rows = activeItems.map((item) => {
    const salePrice = Math.max(
      0.01,
      item.list_price > 0 ? item.list_price : (item.market_price ?? 0.5),
    ).toFixed(2);
    const foilVal = /etched/i.test(item.finish || '')
      ? 'etched'
      : /foil|holo/i.test(item.finish || '')
        ? 'foil'
        : 'normal';
    const manaboxMatch = item.notes?.match(/ManaBox:([^\s·]+)/i);
    const scryfallMatch = item.notes?.match(/Scryfall:([^\s·]+)/i);
    return [
      item.title,
      '',
      item.set_name,
      item.card_number,
      foilVal,
      '',
      item.quantity,
      manaboxMatch?.[1] ?? '',
      scryfallMatch?.[1] ?? '',
      salePrice,
      'false',
      'false',
      mapDeckLedgerConditionToManaPoolManaBox(item.condition),
      item.language || 'English',
      'USD',
    ];
  });
  return buildCsvLines(headers, rows);
}

/**
 * Ensures any marketplace CSV text has formula-injection characters neutralized
 * on every cell while preserving valid CSV quoting.
 */
function sanitizeMarketplaceCsvRows(csvText: string): string {
  const lines = csvText.split(/\r?\n/).filter((l) => l.length > 0);
  return lines
    .map((line) => {
      // Parse simple CSV row cells
      const cells: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (inQuotes) {
          if (ch === '"' && line[i + 1] === '"') {
            cur += '"';
            i += 1;
          } else if (ch === '"') {
            inQuotes = false;
          } else {
            cur += ch;
          }
        } else if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          cells.push(cur);
          cur = '';
        } else {
          cur += ch;
        }
      }
      cells.push(cur);
      return cells.map((cell) => sanitizeCsvExportCell(cell)).join(',');
    })
    .join('\r\n');
}

export async function runCsvExport(params: {
  dataset: CsvExportDatasetId;
  filters: CsvExportFilters;
  workspace: TenantWorkspace;
  mode: 'demo' | 'supabase';
}): Promise<CsvExportOutput> {
  const {dataset, filters, workspace, mode} = params;
  const includeBom = filters.includeBom !== false;
  const orgId = workspace.organization.id;
  const currencyCtx = getOrgCurrencyContext(workspace.organization);
  const dateStamp = new Date().toISOString().slice(0, 10);

  const sb = mode === 'supabase' ? getSupabaseClient() : null;
  if (dataset === 'inventory' || dataset === 'marketplace') {
    let items: InventoryItem[];
    let locations: StorageLocation[];

    if (sb) {
      const [fetchedItems, fetchedLocs] = await Promise.all([
        fetchKeysetPaginated<InventoryItem>((cursor, limit) => {
          let q = sb
            .from('inventory_items')
            .select(CSV_INVENTORY_COLUMNS)
            .eq('org_id', orgId)
            .is('deleted_at', null);
          if (filters.game && filters.game !== 'all') {
            q = q.eq('category', filters.game);
          }
          if (filters.locationId && filters.locationId !== 'all') {
            q = q.eq('location_id', filters.locationId);
          }
          if (filters.status && filters.status !== 'all') {
            q = q.eq('status', filters.status);
          }
          if (cursor?.createdAt) {
            q = q.or(
              `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
            );
          } else if (cursor?.id) {
            q = q.lt('id', cursor.id);
          }
          return q
            .order('created_at', {ascending: false})
            .order('id', {ascending: false})
            .limit(limit) as unknown as PromiseLike<{
            data: InventoryItem[] | null;
            error: {message: string} | null;
          }>;
        }),
        fetchKeysetPaginated<StorageLocation>((cursor, limit) => {
          let q = sb
            .from('storage_locations')
            .select(CSV_STORAGE_LOCATION_COLUMNS)
            .eq('org_id', orgId);
          if (cursor?.id) {
            q = q.gt('id', cursor.id);
          }
          return q.order('id', {ascending: true}).limit(limit) as unknown as PromiseLike<{
            data: StorageLocation[] | null;
            error: {message: string} | null;
          }>;
        }),
      ]);
      items = fetchedItems;
      locations = fetchedLocs;
    } else {
      items = workspace.inventoryItems.filter((i) => !i.deleted_at);
      locations = workspace.storageLocations;
    }

    const filtered = items.filter((item) => {
      if (filters.game && filters.game !== 'all' && item.category !== filters.game) return false;
      if (filters.locationId && filters.locationId !== 'all' && item.location_id !== filters.locationId) return false;
      if (filters.status && filters.status !== 'all' && item.status !== filters.status) return false;
      if (!inDateRange(item.created_at, filters.dateFrom, filters.dateTo)) return false;
      return true;
    });

    if (dataset === 'marketplace') {
      const target = filters.marketplaceTarget ?? 'tcgplayer';
      if (target === 'tcgplayer') {
        const res = exportTcgplayerMassUpdateCsv(filtered);
        return {
          filename: `deckledger-tcgplayer-${dateStamp}.csv`,
          csvText: withOptionalBom(res.csvText, includeBom),
          rowCount: res.rowCount,
          warnings: res.warnings,
          datasetLabel: 'TCGplayer Export',
        };
      }
      if (target === 'mana_pool') {
        const csv = buildManaPoolNativeCsv(filtered);
        const count = filtered.filter((i) => i.quantity > 0).length;
        return {
          filename: `deckledger-manapool-native-${dateStamp}.csv`,
          csvText: withOptionalBom(csv, includeBom),
          rowCount: count,
          warnings: [],
          datasetLabel: 'Mana Pool (Native) Export',
        };
      }
      if (target === 'mana_pool_manabox') {
        const csv = buildManaPoolManaBoxCsv(filtered);
        const count = filtered.filter((i) => i.quantity > 0).length;
        return {
          filename: `deckledger-manapool-manabox-${dateStamp}.csv`,
          csvText: withOptionalBom(csv, includeBom),
          rowCount: count,
          warnings: [],
          datasetLabel: 'Mana Pool (ManaBox Format) Export',
        };
      }
      if (target === 'cardmarket') {
        const rawCsv = buildCardmarketInventoryCsv(filtered);
        const safeCsv = sanitizeMarketplaceCsvRows(rawCsv);
        const count = filtered.filter((i) => i.quantity > 0).length;
        return {
          filename: `deckledger-cardmarket-${dateStamp}.csv`,
          csvText: withOptionalBom(safeCsv, includeBom),
          rowCount: count,
          warnings: [],
          datasetLabel: 'Cardmarket Export',
        };
      }
      // Shopify
      const shopifyCsv = buildShopifyProductsCsv(filtered);
      const count = filtered.filter((i) => i.quantity > 0).length;
      return {
        filename: `deckledger-shopify-${dateStamp}.csv`,
        csvText: withOptionalBom(shopifyCsv, includeBom),
        rowCount: count,
        warnings: [],
        datasetLabel: 'Shopify Export',
      };
    }

    // Standard DeckLedger Inventory export
    const locMap = new Map(locations.map((l) => [l.id, l.name]));
    const headers = [
      'deckledger_id',
      'Title',
      'Game',
      'Set Name',
      'Set Code',
      'Collector #',
      'Rarity',
      'Finish',
      'Condition',
      'Language',
      'Quantity',
      'Unit Cost',
      'Market Price',
      'Currency',
      'Location/Slot',
      'SKU',
      'Graded',
      'Grader',
      'Grade',
      'Cert #',
      'Status',
      'Notes',
    ];

    const rows = filtered.map((item) => {
      const locName = item.location_id ? locMap.get(item.location_id) ?? '' : '';
      const locSlot = [locName, item.location_slot].filter(Boolean).join(' · ');
      const certMatch = item.notes?.match(/Cert\s*#\s*([A-Za-z0-9-]+)/i);
      const isGraded = Boolean(item.grading_company || item.grade_value);
      return [
        item.id,
        item.title,
        item.category,
        item.set_name,
        '',
        item.card_number,
        '',
        item.finish,
        item.condition,
        item.language || 'English',
        item.quantity,
        (item.purchase_cost ?? item.cost_basis ?? 0).toFixed(2),
        item.market_price !== null ? item.market_price.toFixed(2) : '',
        currencyCtx.baseCurrency,
        locSlot,
        item.sku,
        isGraded ? 'Yes' : 'No',
        item.grading_company ?? '',
        item.grade_value ?? '',
        certMatch?.[1] ?? '',
        item.status,
        item.notes,
      ];
    });

    return {
      filename: `deckledger-inventory-${dateStamp}.csv`,
      csvText: withOptionalBom(buildCsvLines(headers, rows), includeBom),
      rowCount: filtered.length,
      warnings: [],
      datasetLabel: 'Inventory',
    };
  }

  if (dataset === 'scans') {
    let scans: ScanItem[];
    let sessions: ScanSession[];
    let bins: SiftBin[];

    if (sb) {
      const [fetchedScans, fetchedSessions, fetchedBins] = await Promise.all([
        fetchKeysetPaginated<ScanItem>((cursor, limit) => {
          let q = sb
            .from('scan_items')
            .select(CSV_SCAN_ITEMS_COLUMNS)
            .eq('org_id', orgId);
          if (filters.game && filters.game !== 'all') {
            q = q.eq('category', filters.game);
          }
          if (filters.status && filters.status !== 'all') {
            q = q.eq('status', filters.status);
          }
          if (cursor?.createdAt) {
            q = q.or(
              `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
            );
          } else if (cursor?.id) {
            q = q.lt('id', cursor.id);
          }
          return q
            .order('created_at', {ascending: false})
            .order('id', {ascending: false})
            .limit(limit) as unknown as PromiseLike<{
            data: ScanItem[] | null;
            error: {message: string} | null;
          }>;
        }),
        fetchKeysetPaginated<ScanSession>((cursor, limit) => {
          let q = sb
            .from('scan_sessions')
            .select(CSV_SCAN_SESSIONS_COLUMNS)
            .eq('org_id', orgId);
          if (cursor?.id) {
            q = q.gt('id', cursor.id);
          }
          return q.order('id', {ascending: true}).limit(limit) as unknown as PromiseLike<{
            data: ScanSession[] | null;
            error: {message: string} | null;
          }>;
        }),
        fetchKeysetPaginated<SiftBin>((cursor, limit) => {
          let q = sb
            .from('sift_bins')
            .select(CSV_SIFT_BINS_COLUMNS)
            .eq('org_id', orgId);
          if (cursor?.id) {
            q = q.gt('id', cursor.id);
          }
          return q.order('id', {ascending: true}).limit(limit) as unknown as PromiseLike<{
            data: SiftBin[] | null;
            error: {message: string} | null;
          }>;
        }),
      ]);
      scans = fetchedScans;
      sessions = fetchedSessions;
      bins = fetchedBins;
    } else {
      scans = workspace.scanItems;
      sessions = workspace.scanSessions;
      bins = workspace.siftBins;
    }

    const filtered = scans.filter((s) => {
      if (filters.game && filters.game !== 'all' && s.category !== filters.game) return false;
      if (filters.status && filters.status !== 'all' && s.status !== filters.status) return false;
      if (!inDateRange(s.created_at, filters.dateFrom, filters.dateTo)) return false;
      return true;
    });

    const sessionMap = new Map(sessions.map((s) => [s.id, s]));
    const binMap = new Map(bins.map((b) => [b.id, b.name]));

    const headers = [
      'Session ID / Date',
      'Title',
      'Game',
      'Set',
      'Collector #',
      'Condition',
      'Finish',
      'Market Price',
      'Status',
      'Sift Bin',
      'Created At',
    ];

    const rows = filtered.map((scan) => {
      const session = sessionMap.get(scan.session_id);
      const sessionLabel = session
        ? `${session.id.slice(0, 8)} (${session.created_at.slice(0, 10)})`
        : scan.session_id.slice(0, 8);
      const finish =
        typeof scan.raw_ai_payload?.finish === 'string'
          ? scan.raw_ai_payload.finish
          : 'Normal';
      return [
        sessionLabel,
        scan.title,
        scan.category,
        scan.set_name,
        scan.card_number,
        scan.condition,
        finish,
        Number.isFinite(scan.estimated_price) ? scan.estimated_price.toFixed(2) : '0.00',
        scan.status,
        scan.assigned_bin_id ? binMap.get(scan.assigned_bin_id) ?? '' : '',
        scan.created_at,
      ];
    });

    return {
      filename: `deckledger-scans-${dateStamp}.csv`,
      csvText: withOptionalBom(buildCsvLines(headers, rows), includeBom),
      rowCount: filtered.length,
      warnings: [],
      datasetLabel: 'Scans',
    };
  }

  if (dataset === 'sales') {
    let orders: Order[];
    let orderItems: OrderItem[];

    if (sb) {
      const [fetchedOrders, fetchedOrderItems] = await Promise.all([
        fetchKeysetPaginated<Order>((cursor, limit) => {
          let q = sb
            .from('orders')
            .select(CSV_ORDERS_COLUMNS)
            .eq('org_id', orgId);
          if (filters.status && filters.status !== 'all') {
            q = q.eq('status', filters.status);
          }
          if (cursor?.createdAt) {
            q = q.or(
              `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
            );
          } else if (cursor?.id) {
            q = q.lt('id', cursor.id);
          }
          return q
            .order('created_at', {ascending: false})
            .order('id', {ascending: false})
            .limit(limit) as unknown as PromiseLike<{
            data: Order[] | null;
            error: {message: string} | null;
          }>;
        }),
        fetchKeysetPaginated<OrderItem>((cursor, limit) => {
          let q = sb
            .from('order_items')
            .select(CSV_ORDER_ITEMS_COLUMNS)
            .eq('org_id', orgId);
          if (cursor?.id) {
            q = q.gt('id', cursor.id);
          }
          return q.order('id', {ascending: true}).limit(limit) as unknown as PromiseLike<{
            data: OrderItem[] | null;
            error: {message: string} | null;
          }>;
        }),
      ]);
      orders = fetchedOrders;
      orderItems = fetchedOrderItems;
    } else {
      orders = workspace.orders;
      orderItems = workspace.orderItems;
    }

    const filteredOrders = orders.filter((o) => {
      if (filters.status && filters.status !== 'all' && o.status !== filters.status) return false;
      if (!inDateRange(o.ordered_at, filters.dateFrom, filters.dateTo)) return false;
      return true;
    });

    const itemsByOrder = new Map<string, OrderItem[]>();
    for (const oi of orderItems) {
      const list = itemsByOrder.get(oi.order_id) ?? [];
      list.push(oi);
      itemsByOrder.set(oi.order_id, list);
    }

    const headers = [
      'Order ID',
      'Channel/Marketplace',
      'Order Date',
      'Buyer/Ref',
      'Item Title',
      'Set/Number',
      'Qty',
      'Gross Price',
      'Marketplace Fee',
      'Shipping Cost',
      'Net Profit',
      'Currency',
      'Status',
    ];

    const rows: Array<Array<string | number>> = [];
    for (const order of filteredOrders) {
      const lineItems = itemsByOrder.get(order.id) ?? [];
      if (lineItems.length === 0) {
        const net = order.total_amount - order.fee_amount - order.shipping_amount;
        rows.push([
          order.external_order_id,
          order.platform,
          order.ordered_at.slice(0, 10),
          order.buyer_name,
          'Order Summary',
          '',
          1,
          order.subtotal.toFixed(2),
          order.fee_amount.toFixed(2),
          order.shipping_amount.toFixed(2),
          net.toFixed(2),
          order.currency ?? currencyCtx.baseCurrency,
          order.status,
        ]);
        continue;
      }

      const itemCount = lineItems.length;
      for (const li of lineItems) {
        const gross = li.unit_price * li.quantity;
        const allocatedFee = order.fee_amount / itemCount;
        const allocatedShipping = order.shipping_amount / itemCount;
        const net = gross - allocatedFee - allocatedShipping;
        rows.push([
          order.external_order_id,
          order.platform,
          order.ordered_at.slice(0, 10),
          order.buyer_name,
          li.title,
          li.sku,
          li.quantity,
          gross.toFixed(2),
          allocatedFee.toFixed(2),
          allocatedShipping.toFixed(2),
          net.toFixed(2),
          order.currency ?? currencyCtx.baseCurrency,
          order.status,
        ]);
      }
    }

    return {
      filename: `deckledger-sales-${dateStamp}.csv`,
      csvText: withOptionalBom(buildCsvLines(headers, rows), includeBom),
      rowCount: rows.length,
      warnings: [],
      datasetLabel: 'Sales / Orders',
    };
  }

  // Locations
  let locations: StorageLocation[];
  let items: InventoryItem[];
  if (sb) {
    const [fetchedLocs, fetchedItems] = await Promise.all([
      fetchKeysetPaginated<StorageLocation>((cursor, limit) => {
        let q = sb
          .from('storage_locations')
          .select(CSV_STORAGE_LOCATION_COLUMNS)
          .eq('org_id', orgId);
        if (cursor?.id) {
          q = q.gt('id', cursor.id);
        }
        return q.order('id', {ascending: true}).limit(limit) as unknown as PromiseLike<{
          data: StorageLocation[] | null;
          error: {message: string} | null;
        }>;
      }),
      fetchKeysetPaginated<InventoryItem>((cursor, limit) => {
        let q = sb
          .from('inventory_items')
          .select('id, location_id, quantity, deleted_at')
          .eq('org_id', orgId)
          .is('deleted_at', null);
        if (cursor?.id) {
          q = q.gt('id', cursor.id);
        }
        return q.order('id', {ascending: true}).limit(limit) as unknown as PromiseLike<{
          data: InventoryItem[] | null;
          error: {message: string} | null;
        }>;
      }),
    ]);
    locations = fetchedLocs;
    items = fetchedItems;
  } else {
    locations = workspace.storageLocations;
    items = workspace.inventoryItems.filter((i) => !i.deleted_at);
  }

  const countByLocation = new Map<string, number>();
  for (const item of items) {
    if (item.location_id) {
      countByLocation.set(
        item.location_id,
        (countByLocation.get(item.location_id) ?? 0) + Math.max(0, item.quantity),
      );
    }
  }

  const filteredLocs = locations.filter((loc) => {
    if (filters.status === 'active' && !loc.is_active) return false;
    if (filters.status === 'inactive' && loc.is_active) return false;
    return true;
  });

  const headers = [
    'Location Name',
    'Type',
    'Parent/Group',
    'Slot Label',
    'Capacity',
    'Current Count',
    'Status',
  ];

  const rows = filteredLocs.map((loc) => [
    loc.name,
    'Storage Unit',
    loc.zone,
    loc.prefix,
    loc.max_capacity,
    countByLocation.get(loc.id) ?? 0,
    loc.is_active ? 'Active' : 'Inactive',
  ]);

  return {
    filename: `deckledger-locations-${dateStamp}.csv`,
    csvText: withOptionalBom(buildCsvLines(headers, rows), includeBom),
    rowCount: filteredLocs.length,
    warnings: [],
    datasetLabel: 'Locations',
  };
}

import type {SupabaseClient} from '@supabase/supabase-js';
import {extractCardMetadata} from '@/src/components/ui/CardTableCells';
import {parseChaosCode} from '@/src/lib/locations/chaosAllocator';
import {toBillingPlanId, type OrgBillingRecord} from '@/src/lib/billing/plans';
import {normalizeCurrency, setDailyFxRates} from '@/src/lib/currency';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {resolveFinishLock} from '@/src/lib/scanning/foil-detection';
import {
  calculatePlatformFees,
  computeNextLocationSlot,
  ensureAllPlatformFeeConfigs,
} from '@/src/lib/formatters';
import {
  readLocalMarketplaceSettings,
  writeLocalMarketplaceSettings,
} from '@/src/lib/marketplaces/settings';
import {resolveOrderShippingFields} from '@/src/lib/orders/shippingCost';
import {getSupabaseClient, isSupabaseConfigured} from '@/src/lib/supabaseClient';
import {normalizeInventoryItemForWrite} from '@/src/lib/inventory/normalize';
import {normalizeFinish} from '@/src/lib/scanning/foil-detection';
import {buildDefaultTemplateForPlatform} from '@/src/lib/templates/defaults';
import type {
  ActivityLogEntry,
  InventoryItem,
  InventoryLotItem,
  MarketplaceConnectionSafe,
  MarketplacePlatform,
  Order,
  OrderPlatform,
  Organization,
  PlanTier,
  StorageLocation,
  TenantWorkspace,
  WorkspaceDiff,
} from '@/src/types/domain';

const DEMO_STORAGE_KEY = 'deckledger_demo_workspace_v1';
export const WORKSPACE_INITIAL_PAGE_SIZE = 500;
export const INVENTORY_ITEMS_LIST_COLUMNS =
  'id,org_id,sku,internal_sku,slot_position,category,title,card_name,set_name,card_number,collector_number,rarity,condition,finish,language,grading_company,grade_value,quantity,is_bulk,cost_basis,purchase_cost,market_price,market_price_usd,source_currency,list_price,location_id,location_slot,image_url,scan_image_url,catalog_image_url,watermarked_image_url,listing_image_source,status,notes,item_type,lot_card_count,lot_pricing_mode,lot_config,tcgplayer_id,tcgplayer_match_meta,manual_price_override,deleted_at,created_at,updated_at';
export const INVENTORY_LOT_ITEMS_COLUMNS =
  'id,org_id,lot_item_id,component_item_id,quantity,unit_market_price_snapshot,unit_cost_snapshot,card_name_snapshot,set_name_snapshot,condition_snapshot,created_at';
export const ORDERS_LIST_COLUMNS =
  'id,org_id,platform,external_order_id,buyer_name,buyer_email,status,subtotal,shipping_amount,shipping_charged,shipping_cost,shipping_currency,shipping_cost_source,platform_fees,net_payout,fee_amount,total_amount,product_weight_oz,value_of_products,tracking_number,carrier,shipping_address,tracking_exported_at,confirmed_shipped_at,tracking_export_batch_id,fulfillment_note,import_meta,ordered_at,created_at,updated_at';
export const ORDER_ITEMS_LIST_COLUMNS =
  'id,org_id,order_id,inventory_item_id,sku,title,quantity,unit_price,created_at';
export function hydrateInventoryLotItems(
  rows: InventoryLotItem[],
  inventoryItems: InventoryItem[],
  storageLocations: StorageLocation[],
): InventoryLotItem[] {
  const invMap = new Map(inventoryItems.map((item) => [item.id, item]));
  const locMap = new Map(storageLocations.map((loc) => [loc.id, loc]));
  return rows.map((row) => {
    const component = row.component_item_id ? invMap.get(row.component_item_id) : undefined;
    const location = component?.location_id ? locMap.get(component.location_id) : undefined;
    return {
      ...row,
      location_id: component?.location_id ?? null,
      location_name: location?.name ?? null,
      location_slot: component?.location_slot ?? null,
      pick_sequence: typeof location?.pick_sequence === 'number' ? location.pick_sequence : null,
      component_sku: component?.sku ?? null,
      component_category: component?.category ?? null,
      component_quantity: component?.quantity ?? null,
    };
  });
}

export function getLotComponentsForItem(
  workspace: Pick<TenantWorkspace, 'inventoryLotItems' | 'inventoryItems' | 'storageLocations'>,
  lotItemId: string,
): InventoryLotItem[] {
  const rows = (workspace.inventoryLotItems ?? []).filter((row) => row.lot_item_id === lotItemId);
  return hydrateInventoryLotItems(rows, workspace.inventoryItems, workspace.storageLocations).sort(
    (a, b) =>
      (a.pick_sequence ?? 1000) - (b.pick_sequence ?? 1000) ||
      (a.location_name ?? '').localeCompare(b.location_name ?? '') ||
      (a.location_slot ?? '').localeCompare(b.location_slot ?? ''),
  );
}

export const MARKETPLACE_LISTINGS_LIST_COLUMNS =
  'id,org_id,inventory_item_id,connection_id,platform,external_listing_id,status,currency,listed_price,listed_quantity,estimated_fees,estimated_earnings,template_id,rendered_title,rendered_description,rendered_payload,manual_price_override,last_error,last_synced_at,created_at,updated_at';
export const REPRICING_PROPOSALS_LIST_COLUMNS =
  'id,org_id,rule_id,listing_id,inventory_item_id,platform,current_price,proposed_price,estimated_fees,estimated_earnings,status,reason,created_at,updated_at';
export const SCAN_ITEMS_LIST_COLUMNS =
  'id,org_id,session_id,batch_id,inventory_item_id,assigned_bin_id,category,title,set_name,card_number,condition,confidence,estimated_price,status,diagnostic_reason,event_fingerprint,raw_ai_payload,image_url,created_at,updated_at';

/**
 * Defensive guard: never allow inline base64 `data:image/` payloads in list hydration.
 * Only `https://` Storage URLs or relative Storage paths are permitted.
 */
export function sanitizeRemoteImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || /^data:image\//i.test(trimmed) || /^data:/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}
const ALL_PLATFORMS: MarketplacePlatform[] = [
  'ebay',
  'shopify',
  'wix',
  'square',
  'mana_pool',
  'woocommerce',
  'tcgplayer',
  'cardmarket',
];

function readDemoStore(): TenantWorkspace {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as TenantWorkspace;
        if (!Array.isArray(parsed.syncQueue)) {
          parsed.syncQueue = [];
        }
        if (!Array.isArray(parsed.sorterDevices)) {
          parsed.sorterDevices = [];
        }
        if (!Array.isArray(parsed.buylistPayoutRules)) {
          const seed = createDemoWorkspace();
          parsed.buylistPayoutRules = seed.buylistPayoutRules;
          parsed.buylistSessions = seed.buylistSessions;
          parsed.buylistItems = seed.buylistItems;
        }
        if (!Array.isArray(parsed.buylistSessions)) {
          parsed.buylistSessions = [];
        }
        if (!Array.isArray(parsed.buylistItems)) {
          parsed.buylistItems = [];
        }
        if (!parsed.organization.base_currency) {
          parsed.organization.base_currency = 'CAD';
        }
        if (parsed.organization.fx_buffer_pct === undefined) {
          parsed.organization.fx_buffer_pct = 2.0;
        }
        if (!parsed.organization.fx_rates_json) {
          parsed.organization.fx_rates_json = {USD: 1, CAD: 1.38, EUR: 0.92};
        }
        if (Array.isArray(parsed.inventoryItems)) {
          const seedImages = new Map(
            createDemoWorkspace().inventoryItems.map((item) => [item.id, item.image_url]),
          );
          parsed.inventoryItems = parsed.inventoryItems.map((item) =>
            !item.image_url && seedImages.get(item.id)
              ? {...item, image_url: seedImages.get(item.id) ?? null}
              : item,
          );
        }
        return parsed;
      }
    } catch {
      // Ignore corrupt localStorage and recreate clean demo data
    }
  }
  const initial = createDemoWorkspace();
  writeDemoStore(initial);
  return initial;
}

function writeDemoStore(workspace: TenantWorkspace): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(workspace));
    } catch {
      // Ignore storage quota errors in restricted environments
    }
  }
}

export function resetDemoStore(): TenantWorkspace {
  const fresh = createDemoWorkspace();
  writeDemoStore(fresh);
  return fresh;
}

let demoSandboxOverride = false;

export function setDemoSandboxOverride(active: boolean): void {
  demoSandboxOverride = active;
}

function resolveClient(client?: SupabaseClient | null): SupabaseClient | null {
  if (demoSandboxOverride) {
    return null;
  }
  if (client) {
    return client;
  }
  return getSupabaseClient();
}

function assertOk(result: {error: {message: string} | null}, context: string): void {
  if (result.error) {
    throw new Error(`${context}: ${result.error.message}`);
  }
}

export async function ensureOrganizationDefaults(
  orgId: string,
  client?: SupabaseClient | null,
): Promise<void> {
  const supabase = resolveClient(client);
  if (!supabase) {
    const store = readDemoStore();
    let changed = false;
    if (!store.siftBins.some((b) => b.name === 'Manual Review')) {
      const now = new Date().toISOString();
      store.siftBins.unshift({
        id: crypto.randomUUID(),
        org_id: orgId,
        rule_set_id: store.siftRuleSets[0]?.id ?? null,
        name: 'Manual Review',
        bin_code: 'REV-01',
        sorter_bin_code: 'BIN_MANUAL',
        destination_location_id: null,
        is_system_locked: true,
        sort_order: 0,
        created_at: now,
        updated_at: now,
      });
      changed = true;
    }
    for (const platform of ALL_PLATFORMS) {
      if (!store.listingTemplates.some((tpl) => tpl.platform === platform && tpl.is_default)) {
        const hasPlatformTpl = store.listingTemplates.some((tpl) => tpl.platform === platform);
        if (!hasPlatformTpl) {
          store.listingTemplates.push(buildDefaultTemplateForPlatform(orgId, platform));
          changed = true;
        }
      }
    }
    if (changed) {
      writeDemoStore(store);
    }
    return;
  }

  // 1. Seed default platform fee configs idempotently
  await supabase.rpc('seed_default_platform_fee_configs', {p_org_id: orgId});

  // 2. Ensure at least one storage location exists
  const locRes = await supabase
    .from('storage_locations')
    .select('id')
    .eq('org_id', orgId)
    .limit(1);
  assertOk(locRes, 'Failed to check storage_locations');
  if (!locRes.data || locRes.data.length === 0) {
    const insertLoc = await supabase
      .from('storage_locations')
      .upsert(
        {
          org_id: orgId,
          name: 'Singles Cabinet A',
          prefix: 'A',
          zone: 'Main Floor',
          max_capacity: 50,
          last_sequence_num: 0,
          next_prefix: 'B',
          is_active: true,
        },
        {onConflict: 'org_id,prefix', ignoreDuplicates: true},
      );
    assertOk(insertLoc, 'Failed to initialize default storage location');
  }

  // 3. Ensure default sift rule set & locked Manual Review bin exist
  const ruleSetRes = await supabase
    .from('sift_rule_sets')
    .select('id')
    .eq('org_id', orgId)
    .eq('is_default', true)
    .limit(1);
  assertOk(ruleSetRes, 'Failed to check default sift rule set');

  let defaultRuleSetId = ruleSetRes.data?.[0]?.id as string | undefined;
  if (!defaultRuleSetId) {
    const insertedSet = await supabase
      .from('sift_rule_sets')
      .insert({
        org_id: orgId,
        name: 'Default Intake Sifter',
        description: 'System default automated routing rules.',
        is_default: true,
      })
      .select('id')
      .single();
    assertOk(insertedSet, 'Failed to create default sift rule set');
    defaultRuleSetId = insertedSet.data?.id as string | undefined;
  }

  const manualBinRes = await supabase
    .from('sift_bins')
    .upsert(
      {
        org_id: orgId,
        rule_set_id: defaultRuleSetId ?? null,
        name: 'Manual Review',
        bin_code: 'REV-01',
        sorter_bin_code: 'BIN_MANUAL',
        destination_location_id: null,
        is_system_locked: true,
        sort_order: 0,
      },
      {onConflict: 'org_id,name', ignoreDuplicates: true},
    );
  assertOk(manualBinRes, 'Failed to ensure locked Manual Review bin');

  // 4. Ensure each marketplace platform has a default listing template
  const tplRes = await supabase
    .from('listing_templates')
    .select('platform, is_default')
    .eq('org_id', orgId);
  assertOk(tplRes, 'Failed to check listing_templates');
  const existingPlatforms = new Set(
    (tplRes.data ?? []).map((row) => String((row as {platform: string}).platform)),
  );
  const missingDefaults = ALL_PLATFORMS.filter((p) => !existingPlatforms.has(p)).map((platform) =>
    buildDefaultTemplateForPlatform(orgId, platform),
  );
  if (missingDefaults.length > 0) {
    for (const tpl of missingDefaults) {
      const insertTplRes = await supabase.from('listing_templates').insert(tpl);
      if (
        insertTplRes.error &&
        insertTplRes.error.code !== '23505' &&
        !/duplicate key|idx_listing_templates_one_default_per_platform/i.test(
          insertTplRes.error.message,
        )
      ) {
        assertOk(insertTplRes, 'Failed to seed default listing_templates');
      }
    }
  }
}

export async function loadTenantWorkspace(
  orgId: string,
  client?: SupabaseClient | null,
): Promise<TenantWorkspace> {
  const supabase = resolveClient(client);
  if (!supabase) {
    return readDemoStore();
  }

  const [
    orgRes,
    membersRes,
    locationsRes,
    inventoryRes,
    inventoryLotItemsRes,
    connectionsRes,
    listingsRes,
    ordersRes,
    orderItemsRes,
    activityRes,
    feeConfigsRes,
    repricingRulesRes,
    repricingProposalsRes,
    siftRuleSetsRes,
    siftBinsRes,
    siftRulesRes,
    scanSessionsRes,
    scanItemsRes,
    listingTemplatesRes,
    syncQueueRes,
    sorterDevicesRes,
    buylistRulesRes,
    buylistSessionsRes,
    buylistItemsRes,
    orgBillingRes,
    fxRatesRes,
    priceRulesRes,
    pendingPriceChangesRes,
    priceChangeLogsRes,
    chaosStreamsRes,
  ] = await Promise.all([
    supabase.from('organizations').select('*').eq('id', orgId).single(),
    supabase.from('org_members').select('*').eq('org_id', orgId).order('created_at', {ascending: true}),
    supabase.from('storage_locations').select('*').eq('org_id', orgId).order('prefix', {ascending: true}),
    supabase
      .from('inventory_items')
      .select(INVENTORY_ITEMS_LIST_COLUMNS, {count: 'exact'})
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .order('created_at', {ascending: false})
      .order('id', {ascending: false})
      .limit(WORKSPACE_INITIAL_PAGE_SIZE),
    supabase
      .from('inventory_lot_items')
      .select(INVENTORY_LOT_ITEMS_COLUMNS)
      .eq('org_id', orgId)
      .order('created_at', {ascending: true}),
    supabase.from('marketplace_connections_safe').select('*').eq('org_id', orgId).order('platform', {ascending: true}),
    supabase
      .from('marketplace_listings')
      .select(MARKETPLACE_LISTINGS_LIST_COLUMNS)
      .eq('org_id', orgId)
      .order('updated_at', {ascending: false})
      .limit(WORKSPACE_INITIAL_PAGE_SIZE),
    supabase
      .from('orders')
      .select(ORDERS_LIST_COLUMNS)
      .eq('org_id', orgId)
      .order('ordered_at', {ascending: false})
      .limit(WORKSPACE_INITIAL_PAGE_SIZE),
    supabase
      .from('order_items')
      .select(ORDER_ITEMS_LIST_COLUMNS)
      .eq('org_id', orgId)
      .limit(WORKSPACE_INITIAL_PAGE_SIZE * 2),
    supabase.from('activity_log').select('*').eq('org_id', orgId).order('created_at', {ascending: false}).limit(100),
    supabase.from('platform_fee_configs').select('*').eq('org_id', orgId).order('platform', {ascending: true}),
    supabase.from('repricing_rules').select('*').eq('org_id', orgId).order('created_at', {ascending: true}),
    supabase
      .from('repricing_proposals')
      .select(REPRICING_PROPOSALS_LIST_COLUMNS)
      .eq('org_id', orgId)
      .order('created_at', {ascending: false})
      .limit(WORKSPACE_INITIAL_PAGE_SIZE),
    supabase.from('sift_rule_sets').select('*').eq('org_id', orgId).order('created_at', {ascending: true}),
    supabase.from('sift_bins').select('*').eq('org_id', orgId).order('sort_order', {ascending: true}),
    supabase.from('sift_rules').select('*').eq('org_id', orgId).order('priority', {ascending: true}),
    supabase.from('scan_sessions').select('*').eq('org_id', orgId).order('created_at', {ascending: false}).limit(100),
    supabase
      .from('scan_items')
      .select(SCAN_ITEMS_LIST_COLUMNS)
      .eq('org_id', orgId)
      .order('created_at', {ascending: false})
      .limit(WORKSPACE_INITIAL_PAGE_SIZE),
    supabase.from('listing_templates').select('*').eq('org_id', orgId).order('platform', {ascending: true}),
    supabase.from('marketplace_sync_queue').select('*').eq('org_id', orgId).order('created_at', {ascending: false}).limit(100),
    supabase.from('sorter_devices').select('*').eq('org_id', orgId).order('created_at', {ascending: false}),
    supabase.from('buylist_payout_rules').select('*').eq('org_id', orgId).order('priority', {ascending: true}),
    supabase.from('buylist_sessions').select('*').eq('org_id', orgId).order('created_at', {ascending: false}),
    supabase.from('buylist_items').select('*').eq('org_id', orgId).order('created_at', {ascending: false}),
    supabase.from('org_billing').select('*').eq('org_id', orgId).limit(1),
    supabase.from('fx_rates').select('base_currency,target_currency,rate').eq('base_currency', 'USD'),
    supabase.from('price_rules').select('*').eq('org_id', orgId).order('priority', {ascending: true}),
    supabase.from('pending_price_changes').select('*').eq('org_id', orgId).order('created_at', {ascending: false}).limit(250),
    supabase.from('price_change_log').select('*').eq('org_id', orgId).order('applied_at', {ascending: false}).limit(200),
    supabase.from('chaos_streams').select('*').eq('org_id', orgId).order('priority', {ascending: true}),
  ]);

  assertOk(orgRes, 'Failed to load organization');
  assertOk(membersRes, 'Failed to load org_members');
  assertOk(locationsRes, 'Failed to load storage_locations');
  assertOk(inventoryRes, 'Failed to load inventory_items');
  assertOk(connectionsRes, 'Failed to load marketplace_connections_safe');
  assertOk(listingsRes, 'Failed to load marketplace_listings');
  assertOk(ordersRes, 'Failed to load orders');
  assertOk(orderItemsRes, 'Failed to load order_items');
  assertOk(activityRes, 'Failed to load activity_log');
  assertOk(feeConfigsRes, 'Failed to load platform_fee_configs');
  assertOk(repricingRulesRes, 'Failed to load repricing_rules');
  assertOk(repricingProposalsRes, 'Failed to load repricing_proposals');
  assertOk(siftRuleSetsRes, 'Failed to load sift_rule_sets');
  assertOk(siftBinsRes, 'Failed to load sift_bins');
  assertOk(siftRulesRes, 'Failed to load sift_rules');
  assertOk(scanSessionsRes, 'Failed to load scan_sessions');
  assertOk(scanItemsRes, 'Failed to load scan_items');
  assertOk(listingTemplatesRes, 'Failed to load listing_templates');
  assertOk(syncQueueRes, 'Failed to load marketplace_sync_queue');

  if (!fxRatesRes.error && Array.isArray(fxRatesRes.data) && fxRatesRes.data.length > 0) {
    const dailyMap: Partial<Record<string, number>> = {};
    for (const row of fxRatesRes.data as Array<{target_currency?: string; rate?: number}>) {
      if (row.target_currency && typeof row.rate === 'number' && Number.isFinite(row.rate) && row.rate > 0) {
        dailyMap[row.target_currency.toUpperCase()] = row.rate;
      }
    }
    setDailyFxRates(dailyMap);
  }

  const mappedInventoryItems = ((inventoryRes.data ?? []) as TenantWorkspace['inventoryItems']).map((item) => {
      const match = item.notes?.match(/TCGPLAYER[:#\s-]*(\d+)/i);
      const meta = extractCardMetadata(item);
      const lock = resolveFinishLock({
        game: item.category,
        rarity: meta.rarity,
        cardName: item.title,
        rawFinish: item.finish,
      });
      const safeFinish =
        item.finish && lock.allowedFinishes.includes(item.finish as typeof lock.finish)
          ? item.finish
          : lock.finish !== 'unknown'
            ? lock.finish
            : item.finish;
      return {
        ...item,
        item_type: item.item_type === 'lot' ? ('lot' as const) : ('single' as const),
        lot_card_count: typeof item.lot_card_count === 'number' ? item.lot_card_count : null,
        lot_pricing_mode: item.lot_pricing_mode ?? null,
        lot_config:
          item.lot_config && typeof item.lot_config === 'object' ? item.lot_config : {},
        finish: safeFinish,
        scan_image_url: sanitizeInventoryImageUrl(item.scan_image_url),
        catalog_image_url: sanitizeInventoryImageUrl(item.catalog_image_url),
        watermarked_image_url: sanitizeInventoryImageUrl(item.watermarked_image_url),
        listing_image_source: (item.listing_image_source === 'scan' ||
        item.listing_image_source === 'catalog'
          ? item.listing_image_source
          : 'auto') as InventoryItem['listing_image_source'],
        ...(item.tcgplayer_id
          ? {tcgplayer_id: item.tcgplayer_id}
          : match?.[1]
            ? {tcgplayer_id: match[1]}
            : {}),
      };
    });

  const mappedStorageLocations = ((locationsRes.data ?? []) as TenantWorkspace['storageLocations']).map((loc) => ({
    ...loc,
    box_label:
      loc.box_label ??
      parseChaosCode(loc.prefix)?.boxLabel ??
      (loc.box_number != null ? String(loc.box_number) : null),
  }));

  return {
    organization: orgRes.data as Organization,
    members: (membersRes.data ?? []) as TenantWorkspace['members'],
    storageLocations: mappedStorageLocations,
    chaosStreams: (
      (!chaosStreamsRes.error ? (chaosStreamsRes.data ?? []) : []) as NonNullable<
        TenantWorkspace['chaosStreams']
      >
    ).map((stream) => {
      const ruleBoxLabel =
        stream.routing_rules &&
        typeof stream.routing_rules === 'object' &&
        'boxLabel' in stream.routing_rules &&
        typeof (stream.routing_rules as {boxLabel?: unknown}).boxLabel === 'string'
          ? (stream.routing_rules as {boxLabel: string}).boxLabel
          : undefined;
      return {
        ...stream,
        current_box_label:
          stream.current_box_label ?? ruleBoxLabel ?? String(stream.current_box_number ?? 1),
      };
    }),
    inventoryItems: mappedInventoryItems,
    inventoryLotItems: hydrateInventoryLotItems(
      (!inventoryLotItemsRes.error
        ? (inventoryLotItemsRes.data ?? [])
        : []) as InventoryLotItem[],
      mappedInventoryItems,
      mappedStorageLocations,
    ),
    inventoryTotalCount:
      typeof (inventoryRes as {count?: number | null}).count === 'number'
        ? ((inventoryRes as {count: number}).count)
        : mappedInventoryItems.length,
    marketplaceConnections: ((connectionsRes.data ?? []) as MarketplaceConnectionSafe[]).map((c) => ({
      ...c,
      settings:
        c.settings && Object.keys(c.settings).length > 0
          ? c.settings
          : readLocalMarketplaceSettings(orgId, c.platform),
    })),
    marketplaceListings: ((listingsRes.data ?? []) as TenantWorkspace['marketplaceListings']).map(
      (listing) => {
        const linkedItem = mappedInventoryItems.find(
          (item) => item.id === listing.inventory_item_id,
        );
        return {
          ...listing,
          inventory_catalog_image_url: linkedItem?.catalog_image_url ?? null,
          inventory_scan_image_url: linkedItem?.scan_image_url ?? null,
          inventory_watermarked_image_url: linkedItem?.watermarked_image_url ?? null,
          inventory_image_url: linkedItem?.image_url ?? null,
        };
      },
    ),
    orders: (ordersRes.data ?? []) as TenantWorkspace['orders'],
    orderItems: (orderItemsRes.data ?? []) as TenantWorkspace['orderItems'],
    activityLog: (activityRes.data ?? []) as ActivityLogEntry[],
    platformFeeConfigs: ensureAllPlatformFeeConfigs(
      orgId,
      (feeConfigsRes.data ?? []) as TenantWorkspace['platformFeeConfigs'],
      normalizeCurrency(
        (orgRes.data as Organization).base_currency ?? (orgRes.data as Organization).currency,
        'USD',
      ),
    ),
    repricingRules: (repricingRulesRes.data ?? []) as TenantWorkspace['repricingRules'],
    repricingProposals: (repricingProposalsRes.data ?? []) as TenantWorkspace['repricingProposals'],
    priceRules: priceRulesRes.error ? [] : ((priceRulesRes.data ?? []) as NonNullable<TenantWorkspace['priceRules']>),
    pendingPriceChanges: pendingPriceChangesRes.error ? [] : ((pendingPriceChangesRes.data ?? []) as NonNullable<TenantWorkspace['pendingPriceChanges']>),
    priceChangeLogs: priceChangeLogsRes.error ? [] : ((priceChangeLogsRes.data ?? []) as NonNullable<TenantWorkspace['priceChangeLogs']>),
    siftRuleSets: (siftRuleSetsRes.data ?? []) as TenantWorkspace['siftRuleSets'],
    siftBins: (siftBinsRes.data ?? []) as TenantWorkspace['siftBins'],
    siftRules: (siftRulesRes.data ?? []) as TenantWorkspace['siftRules'],
    scanSessions: (scanSessionsRes.data ?? []) as TenantWorkspace['scanSessions'],
    scanItems: ((scanItemsRes.data ?? []) as TenantWorkspace['scanItems']).map((item) => ({
      ...item,
      image_url: sanitizeRemoteImageUrl(item.image_url),
    })),
    listingTemplates: (listingTemplatesRes.data ?? []) as TenantWorkspace['listingTemplates'],
    syncQueue: (syncQueueRes.data ?? []) as TenantWorkspace['syncQueue'],
    sorterDevices: sorterDevicesRes.error ? [] : ((sorterDevicesRes.data ?? []) as TenantWorkspace['sorterDevices']),
    buylistPayoutRules: buylistRulesRes.error ? [] : ((buylistRulesRes.data ?? []) as TenantWorkspace['buylistPayoutRules']),
    buylistSessions: buylistSessionsRes.error ? [] : ((buylistSessionsRes.data ?? []) as TenantWorkspace['buylistSessions']),
    buylistItems: buylistItemsRes.error ? [] : ((buylistItemsRes.data ?? []) as TenantWorkspace['buylistItems']),
    customCategories: [],
    billing: (() => {
      if (orgBillingRes.error || !orgBillingRes.data) return undefined;
      const rawRow = Array.isArray(orgBillingRes.data)
        ? orgBillingRes.data[0]
        : orgBillingRes.data;
      if (!rawRow) return undefined;
      const row = rawRow as OrgBillingRecord;
      const org = orgRes.data as Organization;
      if (!row.stripe_subscription_id && row.plan_id === 'trial') {
        const expectedPlanId = toBillingPlanId(org.plan_tier);
        return {
          ...row,
          plan_id: expectedPlanId,
          status: 'active',
          trial_ends_at: null,
        };
      }
      return row;
    })(),
  };
}

function mergeById<T extends {id: string}>(
  existing: T[],
  upserts?: T[],
  deleteIds?: string[],
): T[] {
  const deleteSet = new Set(deleteIds ?? []);
  const map = new Map<string, T>();
  for (const row of existing) {
    if (!deleteSet.has(row.id)) {
      map.set(row.id, row);
    }
  }
  for (const row of upserts ?? []) {
    if (!deleteSet.has(row.id)) {
      map.set(row.id, row);
    }
  }
  return Array.from(map.values());
}

export async function loadMoreInventoryItems(params: {
  orgId: string;
  cursorCreatedAt: string;
  cursorId: string;
  limit?: number;
  client?: SupabaseClient | null;
}): Promise<InventoryItem[]> {
  const supabase = resolveClient(params.client);
  if (!supabase) {
    return [];
  }
  const pageSize = Math.max(1, Math.min(1000, params.limit ?? WORKSPACE_INITIAL_PAGE_SIZE));
  const res = await supabase
    .from('inventory_items')
    .select(INVENTORY_ITEMS_LIST_COLUMNS)
    .eq('org_id', params.orgId)
    .is('deleted_at', null)
    .or(
      `created_at.lt.${params.cursorCreatedAt},and(created_at.eq.${params.cursorCreatedAt},id.lt.${params.cursorId})`,
    )
    .order('created_at', {ascending: false})
    .order('id', {ascending: false})
    .limit(pageSize);

  assertOk(res, 'Failed to load more inventory_items');
  return (res.data ?? []) as InventoryItem[];
}

export function sanitizeInventoryImageUrl(url: string | null | undefined): string | null {
  if (typeof url !== 'string') {
    return null;
  }
  const trimmed = url.trim();
  if (!trimmed || /^data:image\//i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export async function persistWorkspaceDiff(
  orgId: string,
  diff: WorkspaceDiff,
  client?: SupabaseClient | null,
): Promise<void> {
  const supabase = resolveClient(client);
  if (!supabase) {
    const store = readDemoStore();
    if (diff.organization && diff.organization.id === orgId) {
      store.organization = diff.organization;
    }
    if (diff.storageLocations) {
      store.storageLocations = mergeById(store.storageLocations, diff.storageLocations.upserts, diff.storageLocations.deleteIds);
    }
    if (diff.chaosStreams) {
      store.chaosStreams = mergeById(store.chaosStreams ?? [], diff.chaosStreams.upserts, diff.chaosStreams.deleteIds);
    }
    if (diff.siftRuleSets) {
      store.siftRuleSets = mergeById(store.siftRuleSets, diff.siftRuleSets.upserts, diff.siftRuleSets.deleteIds);
    }
    if (diff.siftBins) {
      const safeDeleteIds = (diff.siftBins.deleteIds ?? []).filter((id) => {
        const bin = store.siftBins.find((b) => b.id === id);
        return bin ? !bin.is_system_locked && bin.name !== 'Manual Review' : true;
      });
      store.siftBins = mergeById(store.siftBins, diff.siftBins.upserts, safeDeleteIds);
    }
    if (diff.siftRules) {
      store.siftRules = mergeById(store.siftRules, diff.siftRules.upserts, diff.siftRules.deleteIds);
    }
    if (diff.platformFeeConfigs?.upserts) {
      store.platformFeeConfigs = mergeById(store.platformFeeConfigs, diff.platformFeeConfigs.upserts);
    }
    if (diff.listingTemplates) {
      store.listingTemplates = mergeById(store.listingTemplates, diff.listingTemplates.upserts, diff.listingTemplates.deleteIds);
    }
    if (diff.inventoryItems) {
      store.inventoryItems = mergeById(store.inventoryItems, diff.inventoryItems.upserts, diff.inventoryItems.deleteIds);
    }
    if (diff.inventoryLotItems) {
      store.inventoryLotItems = mergeById(
        store.inventoryLotItems ?? [],
        diff.inventoryLotItems.upserts,
        diff.inventoryLotItems.deleteIds,
      );
    }
    if (diff.marketplaceConnections) {
      store.marketplaceConnections = mergeById(
        store.marketplaceConnections,
        diff.marketplaceConnections.upserts,
        diff.marketplaceConnections.deleteIds,
      );
    }
    if (diff.marketplaceListings) {
      const recalculated = diff.marketplaceListings.upserts?.map((listing) => {
        const calc = calculatePlatformFees(listing.platform, listing.listed_price, store.platformFeeConfigs);
        return {
          ...listing,
          estimated_fees: calc.estimatedFees,
          estimated_earnings: calc.estimatedEarnings,
        };
      });
      store.marketplaceListings = mergeById(store.marketplaceListings, recalculated, diff.marketplaceListings.deleteIds);
    }
    if (diff.repricingRules) {
      store.repricingRules = mergeById(store.repricingRules, diff.repricingRules.upserts, diff.repricingRules.deleteIds);
    }
    if (diff.repricingProposals) {
      store.repricingProposals = mergeById(store.repricingProposals, diff.repricingProposals.upserts, diff.repricingProposals.deleteIds);
    }
    if (diff.priceRules) {
      store.priceRules = mergeById(store.priceRules ?? [], diff.priceRules.upserts, diff.priceRules.deleteIds);
    }
    if (diff.pendingPriceChanges) {
      store.pendingPriceChanges = mergeById(store.pendingPriceChanges ?? [], diff.pendingPriceChanges.upserts, diff.pendingPriceChanges.deleteIds);
    }
    if (diff.priceChangeLogs?.inserts?.length) {
      store.priceChangeLogs = [...diff.priceChangeLogs.inserts, ...(store.priceChangeLogs ?? [])].slice(0, 200);
    }
    if (diff.scanSessions) {
      store.scanSessions = mergeById(store.scanSessions, diff.scanSessions.upserts, diff.scanSessions.deleteIds);
    }
    if (diff.scanItems) {
      store.scanItems = mergeById(store.scanItems, diff.scanItems.upserts, diff.scanItems.deleteIds);
    }
    if (diff.orders?.upserts) {
      store.orders = mergeById(store.orders, diff.orders.upserts);
    }
    if (diff.orderItems?.upserts) {
      store.orderItems = mergeById(store.orderItems, diff.orderItems.upserts);
    }
    if (diff.syncQueue) {
      store.syncQueue = mergeById(store.syncQueue, diff.syncQueue.upserts, diff.syncQueue.deleteIds);
    }
    if (diff.listingBatches) {
      store.listingBatches = mergeById(
        store.listingBatches ?? [],
        diff.listingBatches.upserts,
        diff.listingBatches.deleteIds,
      );
    }
    if (diff.sorterDevices) {
      store.sorterDevices = mergeById(store.sorterDevices ?? [], diff.sorterDevices.upserts, diff.sorterDevices.deleteIds);
    }
    if (diff.buylistPayoutRules) {
      store.buylistPayoutRules = mergeById(store.buylistPayoutRules ?? [], diff.buylistPayoutRules.upserts, diff.buylistPayoutRules.deleteIds);
    }
    if (diff.buylistSessions) {
      store.buylistSessions = mergeById(store.buylistSessions ?? [], diff.buylistSessions.upserts, diff.buylistSessions.deleteIds);
    }
    if (diff.buylistItems) {
      store.buylistItems = mergeById(store.buylistItems ?? [], diff.buylistItems.upserts, diff.buylistItems.deleteIds);
    }
    if (diff.activityLog?.inserts?.length) {
      store.activityLog = [...diff.activityLog.inserts, ...store.activityLog].slice(0, 150);
    }
    writeDemoStore(store);
    return;
  }

  // Parent-to-child FK-ordered idempotent upserts
  if (diff.organization) {
    const res = await supabase
      .from('organizations')
      .update({
        name: diff.organization.name,
        plan_tier: diff.organization.plan_tier,
        currency: diff.organization.base_currency ?? diff.organization.currency,
        base_currency: diff.organization.base_currency ?? diff.organization.currency,
        fx_buffer_pct: diff.organization.fx_buffer_pct ?? 2.0,
        fx_rates_json: diff.organization.fx_rates_json ?? {USD: 1, CAD: 1.38, EUR: 0.92},
        fx_updated_at: diff.organization.fx_updated_at ?? null,
        settings: diff.organization.settings ?? {},
      })
      .eq('id', orgId);
    assertOk(res, 'Failed to update organization');

    // Keep non-Stripe org_billing rows in sync when plan_tier changes
    const expectedPlanId = toBillingPlanId(diff.organization.plan_tier);
    const {data: existingBilling} = await supabase
      .from('org_billing')
      .select('stripe_subscription_id')
      .eq('org_id', orgId)
      .maybeSingle();
    if (!existingBilling || !(existingBilling as {stripe_subscription_id?: string | null}).stripe_subscription_id) {
      await supabase
        .from('org_billing')
        .upsert(
          {
            org_id: orgId,
            plan_id: expectedPlanId,
            status: expectedPlanId === 'trial' ? 'trialing' : 'active',
            trial_ends_at: null,
            updated_at: new Date().toISOString(),
          },
          {onConflict: 'org_id'},
        );
    }
  }

  if (diff.storageLocations?.upserts?.length) {
    let res = await supabase
      .from('storage_locations')
      .upsert(diff.storageLocations.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    if (res.error && res.error.message.includes('box_label')) {
      const legacyLocs = diff.storageLocations.upserts.map(({box_label: _bl, ...rest}) => ({
        ...rest,
        org_id: orgId,
      }));
      res = await supabase.from('storage_locations').upsert(legacyLocs, {onConflict: 'id'});
    }
    assertOk(res, 'Failed to upsert storage_locations');
  }

  if (diff.chaosStreams?.upserts?.length) {
    let res = await supabase
      .from('chaos_streams')
      .upsert(diff.chaosStreams.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    if (res.error && res.error.message.includes('current_box_label')) {
      const legacyStreams = diff.chaosStreams.upserts.map(
        ({current_box_label, routing_rules, ...rest}) => ({
          ...rest,
          org_id: orgId,
          routing_rules: {
            ...(routing_rules ?? {}),
            ...(current_box_label ? {boxLabel: current_box_label} : {}),
          },
        }),
      );
      res = await supabase.from('chaos_streams').upsert(legacyStreams, {onConflict: 'id'});
    }
    assertOk(res, 'Failed to upsert chaos_streams');
  }

  if (diff.siftRuleSets?.upserts?.length) {
    const res = await supabase
      .from('sift_rule_sets')
      .upsert(diff.siftRuleSets.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert sift_rule_sets');
  }

  if (diff.siftBins?.upserts?.length) {
    const res = await supabase
      .from('sift_bins')
      .upsert(diff.siftBins.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert sift_bins');
  }

  if (diff.siftRules?.upserts?.length) {
    const sanitizedRules = diff.siftRules.upserts.map((r) => ({
      id: r.id,
      org_id: orgId,
      rule_set_id: r.rule_set_id,
      target_bin_id: r.target_bin_id,
      priority: r.priority,
      category: r.category,
      min_market_price: r.min_market_price,
      max_market_price: r.max_market_price,
      condition_in: r.condition_in,
      is_foil: r.is_foil,
      action: r.action,
      is_active: r.is_active,
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));
    const res = await supabase
      .from('sift_rules')
      .upsert(sanitizedRules, {onConflict: 'id'});
    assertOk(res, 'Failed to upsert sift_rules');
  }

  if (diff.platformFeeConfigs?.upserts?.length) {
    const res = await supabase
      .from('platform_fee_configs')
      .upsert(diff.platformFeeConfigs.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'org_id,platform'});
    assertOk(res, 'Failed to upsert platform_fee_configs');
  }

  if (diff.listingTemplates?.upserts?.length) {
    const res = await supabase
      .from('listing_templates')
      .upsert(diff.listingTemplates.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert listing_templates');
  }

function normalizeInventoryCondition(
  raw: unknown,
): 'NM' | 'LP' | 'MP' | 'HP' | 'DMG' | 'Graded' {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!s) return 'NM';
  if (s === 'nm' || s === 'near mint' || s === 'near_mint' || s === 'mint' || s === 'mt' || s === 'm') {
    return 'NM';
  }
  if (s === 'lp' || s === 'lightly played' || s === 'lightly_played' || s === 'excellent' || s === 'ex') {
    return 'LP';
  }
  if (s === 'mp' || s === 'moderately played' || s === 'moderately_played' || s === 'good' || s === 'gd') {
    return 'MP';
  }
  if (s === 'hp' || s === 'heavily played' || s === 'heavily_played' || s === 'played' || s === 'pl') {
    return 'HP';
  }
  if (s === 'dmg' || s === 'damaged' || s === 'poor' || s === 'po') {
    return 'DMG';
  }
  if (s === 'graded' || s === 'slab' || /^(psa|bgs|cgc|sgc|tag|ace)\b/.test(s)) {
    return 'Graded';
  }
  return 'NM';
}

  if (diff.inventoryItems?.upserts?.length) {
    const sanitizedInventory = diff.inventoryItems.upserts.map((r) => {
      const normalized = normalizeInventoryItemForWrite(r);
      const {tcgplayer_id: tcgId, ...dbRow} = normalized;
      const cleanTcgId = tcgId?.trim();
      const hasTag = cleanTcgId && dbRow.notes?.includes(`TCGPLAYER:${cleanTcgId}`);
      const notes =
        cleanTcgId && !hasTag
          ? [dbRow.notes?.trim(), `TCGPLAYER:${cleanTcgId}`].filter(Boolean).join(' · ')
          : dbRow.notes;
      return {
        ...dbRow,
        rarity: typeof dbRow.rarity === 'string' ? dbRow.rarity : '',
        condition: normalizeInventoryCondition(dbRow.condition),
        finish: normalizeFinish(dbRow.finish),
        image_url: sanitizeInventoryImageUrl(dbRow.image_url),
        scan_image_url: sanitizeInventoryImageUrl(dbRow.scan_image_url),
        catalog_image_url: sanitizeInventoryImageUrl(dbRow.catalog_image_url),
        watermarked_image_url: sanitizeInventoryImageUrl(dbRow.watermarked_image_url),
        listing_image_source:
          dbRow.listing_image_source === 'scan' ||
          dbRow.listing_image_source === 'catalog'
            ? dbRow.listing_image_source
            : 'auto',
        notes,
        org_id: orgId,
      };
    });
    const seenBatchSkus = new Set<string>();
    const dedupedInventory = sanitizedInventory.map((row) => {
      const rawSku = typeof row.sku === 'string' ? row.sku.trim() : '';
      if (!rawSku) return row;
      let candidate = rawSku;
      if (seenBatchSkus.has(candidate.toUpperCase())) {
        const suffix = (typeof row.id === 'string' ? row.id : crypto.randomUUID())
          .slice(0, 6)
          .toUpperCase();
        candidate = `${rawSku}-${suffix}`;
      }
      seenBatchSkus.add(candidate.toUpperCase());
      return candidate === row.sku ? row : {...row, sku: candidate};
    });

    let res = await supabase
      .from('inventory_items')
      .upsert(dedupedInventory, {onConflict: 'id'});
    if (
      res.error &&
      (res.error.code === '23505' || /idx_inventory_items_org_sku_unique/i.test(res.error.message))
    ) {
      const skus = dedupedInventory
        .map((r) => (typeof r.sku === 'string' ? r.sku : ''))
        .filter(Boolean);
      const {data: existingRows} =
        skus.length > 0
          ? await supabase
              .from('inventory_items')
              .select('id, sku')
              .eq('org_id', orgId)
              .in('sku', skus)
          : {data: [] as Array<{id: string; sku: string}>};
      const ownerBySku = new Map<string, string>();
      for (const existing of (existingRows ?? []) as Array<{id: string; sku: string}>) {
        if (existing.sku) ownerBySku.set(existing.sku.toUpperCase(), existing.id);
      }
      const rekeyed = dedupedInventory.map((row) => {
        const rawSku = typeof row.sku === 'string' ? row.sku : '';
        const ownerId = rawSku ? ownerBySku.get(rawSku.toUpperCase()) : undefined;
        if (ownerId && ownerId !== row.id) {
          const suffix = (typeof row.id === 'string' ? row.id : crypto.randomUUID())
            .slice(0, 6)
            .toUpperCase();
          return {...row, sku: `${rawSku}-${suffix}`};
        }
        return row;
      });
      res = await supabase
        .from('inventory_items')
        .upsert(rekeyed, {onConflict: 'id'});
    }
    assertOk(res, 'Failed to upsert inventory_items');
  }

  if (diff.marketplaceConnections?.deleteIds?.length) {
    const res = await supabase
      .from('marketplace_connections')
      .delete()
      .eq('org_id', orgId)
      .in('id', diff.marketplaceConnections.deleteIds);
    assertOk(res, 'Failed to delete marketplace_connections');
  }

  if (diff.marketplaceConnections?.upserts?.length) {
    for (const c of diff.marketplaceConnections.upserts) {
      if (c.settings) {
        writeLocalMarketplaceSettings(orgId, c.platform, c.settings);
      }
    }
    const safeRows = diff.marketplaceConnections.upserts.map((c) => ({
      id: c.id,
      org_id: orgId,
      platform: c.platform,
      account_label: c.account_label,
      external_store_id: c.external_store_id,
      status: c.status,
      mode: c.mode,
      last_synced_at: c.last_synced_at,
      ...(c.settings ? {settings: c.settings} : {}),
    }));
    const res = await supabase
      .from('marketplace_connections')
      .upsert(safeRows, {onConflict: 'org_id,platform'});
    if (res.error && /settings/i.test(res.error.message ?? '')) {
      // Fallback if 20261227000000_marketplace_settings.sql hasn't been applied yet
      const fallbackRows = safeRows.map(({settings: _s, ...rest}) => rest);
      const retryRes = await supabase
        .from('marketplace_connections')
        .upsert(fallbackRows, {onConflict: 'org_id,platform'});
      assertOk(retryRes, 'Failed to upsert marketplace_connections');
    } else {
      assertOk(res, 'Failed to upsert marketplace_connections');
    }
  }

  const persistedListingIdByClientId = new Map<string, string>();
  if (diff.marketplaceListings?.upserts?.length) {
    const clientIdToKey = new Map<string, string>();
    const dedupedByKey = new Map<string, Record<string, unknown>>();
    for (const listing of diff.marketplaceListings.upserts) {
      const key = `${orgId}:${listing.inventory_item_id}:${listing.platform}`;
      if (listing.id) clientIdToKey.set(listing.id, key);
      const {
        id: _clientId,
        inventory_catalog_image_url: _hydratedCatalog,
        inventory_scan_image_url: _hydratedScan,
        inventory_watermarked_image_url: _hydratedWatermarked,
        inventory_image_url: _hydratedImage,
        ...withoutHydratedImages
      } = listing;
      dedupedByKey.set(key, {...withoutHydratedImages, org_id: orgId});
    }
    const payload = Array.from(dedupedByKey.values());
    const runListingUpsert = async (rows: Array<Record<string, unknown>>) => {
      const query = supabase
        .from('marketplace_listings')
        .upsert(rows, {onConflict: 'org_id,inventory_item_id,platform'});
      return typeof (query as {select?: unknown}).select === 'function'
        ? await query.select('*')
        : await query;
    };
    let res = await runListingUpsert(payload);
    if (
      res.error &&
      /external_listing_id/i.test(res.error.message ?? '') &&
      /null value|null constraint|not-null/i.test(res.error.message ?? '')
    ) {
      // Some hosted databases enforce NOT NULL on external_listing_id even though
      // drafts intentionally store null. Retry with a stable local placeholder so
      // draft saves still succeed until the column is made nullable.
      const fallbackPayload = payload.map((row) => ({
        ...row,
        external_listing_id:
          row.external_listing_id ||
          `DL-DRAFT-${String(row.platform ?? 'MKT').slice(0, 3).toUpperCase()}-${String(row.inventory_item_id ?? row.id ?? crypto.randomUUID()).replace(/-/g, '').slice(0, 10).toUpperCase()}`,
      }));
      res = await runListingUpsert(fallbackPayload);
    }
    assertOk(res, 'Failed to upsert marketplace_listings');
    const persistedRows = Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : [];
    const persistedIdByKey = new Map<string, string>();
    for (const row of persistedRows) {
      const key = `${String(row.org_id ?? orgId)}:${String(row.inventory_item_id ?? '')}:${String(row.platform ?? '')}`;
      if (typeof row.id === 'string' && row.id) persistedIdByKey.set(key, row.id);
    }
    for (const [clientId, key] of clientIdToKey) {
      const persistedId = persistedIdByKey.get(key);
      if (persistedId) persistedListingIdByClientId.set(clientId, persistedId);
    }
  }

  if (diff.repricingRules?.upserts?.length) {
    const payload = diff.repricingRules.upserts.map((r) => ({...r, org_id: orgId}));
    let res = await supabase
      .from('repricing_rules')
      .upsert(payload, {onConflict: 'id'});
    if (res.error && /set_filter|condition_filter|language_filter|min_market_price|max_market_price|ceiling_price|rounding_mode|repricing_rules_rounding_mode_check|skip_non_english|fee_percent_override|fixed_fee_override|platforms|priority|schema cache/i.test(res.error.message)) {
      const legacyPayload = payload.map((row) => {
        const clone = {...row} as Record<string, unknown>;
        delete clone.platforms;
        delete clone.set_filter;
        delete clone.condition_filter;
        delete clone.language_filter;
        delete clone.min_market_price;
        delete clone.max_market_price;
        delete clone.ceiling_price;
        if (
          clone.rounding_mode !== 'charm' &&
          clone.rounding_mode !== 'quarter' &&
          clone.rounding_mode !== 'exact'
        ) {
          clone.rounding_mode = 'charm';
        }
        delete clone.skip_non_english;
        delete clone.fee_percent_override;
        delete clone.fixed_fee_override;
        delete clone.priority;
        return clone;
      });
      res = await supabase
        .from('repricing_rules')
        .upsert(legacyPayload, {onConflict: 'id'});
    }
    assertOk(res, 'Failed to upsert repricing_rules');
  }

  if (diff.repricingProposals?.upserts?.length) {
    const res = await supabase
      .from('repricing_proposals')
      .upsert(diff.repricingProposals.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert repricing_proposals');
  }

  if (diff.scanSessions?.upserts?.length) {
    const payload = diff.scanSessions.upserts.map((r) => ({...r, org_id: orgId}));
    let res = await supabase
      .from('scan_sessions')
      .upsert(payload, {onConflict: 'id'});
    if (res.error && /close_reason|closed_at|schema cache/i.test(res.error.message)) {
      const legacyPayload = payload.map((row) => {
        const clone = {...row} as Record<string, unknown>;
        delete clone.close_reason;
        delete clone.closed_at;
        return clone;
      });
      res = await supabase
        .from('scan_sessions')
        .upsert(legacyPayload, {onConflict: 'id'});
    }
    assertOk(res, 'Failed to upsert scan_sessions');
  }

  if (diff.scanItems?.upserts?.length) {
    const rows = diff.scanItems.upserts.map((r) => ({
      ...r,
      org_id: orgId,
      // Hard guard: never persist inline base64 data URLs into scan_items.image_url
      image_url:
        typeof r.image_url === 'string' && r.image_url.startsWith('data:')
          ? null
          : r.image_url,
    }));
    const hasFingerprints = rows.every((r) => Boolean(r.event_fingerprint));
    let res = await supabase
      .from('scan_items')
      .upsert(
        rows,
        hasFingerprints
          ? {onConflict: 'session_id,event_fingerprint', ignoreDuplicates: true}
          : {onConflict: 'id'},
      );
    if (res.error && /batch_id|diagnostic_reason|event_fingerprint|on conflict/i.test(res.error.message)) {
      const legacyRows = rows.map(
        ({batch_id: _b, diagnostic_reason: _d, event_fingerprint: _e, ...rest}) => rest,
      );
      res = await supabase
        .from('scan_items')
        .upsert(legacyRows, {onConflict: 'id'});
    }
    assertOk(res, 'Failed to upsert scan_items');
  }

  if (diff.orders?.upserts?.length) {
    const res = await supabase
      .from('orders')
      .upsert(diff.orders.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert orders');
  }

  if (diff.orderItems?.upserts?.length) {
    const res = await supabase
      .from('order_items')
      .upsert(diff.orderItems.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert order_items');
  }

  if (diff.listingBatches?.upserts?.length) {
    const res = await supabase
      .from('listing_batches')
      .upsert(diff.listingBatches.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    if (res.error && !/listing_batches/i.test(res.error.message)) {
      assertOk(res, 'Failed to upsert listing_batches');
    }
  }

  if (diff.syncQueue?.upserts?.length) {
    const queuedJobs = diff.syncQueue.upserts.map((job) => {
      const oldListingId =
        job.listing_id ??
        (typeof job.payload?.listingId === 'string' ? job.payload.listingId : null);
      const persistedId = oldListingId ? persistedListingIdByClientId.get(oldListingId) : undefined;
      if (!persistedId) return {...job, org_id: orgId};
      return {
        ...job,
        org_id: orgId,
        listing_id: persistedId,
        payload:
          job.payload && typeof job.payload === 'object' && 'listingId' in job.payload
            ? {...job.payload, listingId: persistedId}
            : job.payload,
      };
    });
    const res = await supabase
      .from('marketplace_sync_queue')
      .upsert(queuedJobs, {onConflict: 'id'});
    assertOk(res, 'Failed to upsert marketplace_sync_queue');
  }

  if (diff.sorterDevices?.upserts?.length) {
    const res = await supabase
      .from('sorter_devices')
      .upsert(diff.sorterDevices.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert sorter_devices');
  }

  if (diff.buylistPayoutRules?.upserts?.length) {
    const res = await supabase
      .from('buylist_payout_rules')
      .upsert(diff.buylistPayoutRules.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert buylist_payout_rules');
  }

  if (diff.buylistSessions?.upserts?.length) {
    const res = await supabase
      .from('buylist_sessions')
      .upsert(diff.buylistSessions.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert buylist_sessions');
  }

  if (diff.buylistItems?.upserts?.length) {
    const res = await supabase
      .from('buylist_items')
      .upsert(diff.buylistItems.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert buylist_items');
  }

  if (diff.activityLog?.inserts?.length) {
    const res = await supabase
      .from('activity_log')
      .insert(diff.activityLog.inserts.map((r) => ({...r, org_id: orgId})));
    assertOk(res, 'Failed to insert activity_log');
  }

  if (diff.priceRules?.upserts?.length) {
    const res = await supabase
      .from('price_rules')
      .upsert(diff.priceRules.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert price_rules');
  }

  if (diff.pendingPriceChanges?.upserts?.length) {
    const res = await supabase
      .from('pending_price_changes')
      .upsert(diff.pendingPriceChanges.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert pending_price_changes');
  }

  if (diff.priceChangeLogs?.inserts?.length) {
    const res = await supabase
      .from('price_change_log')
      .insert(diff.priceChangeLogs.inserts.map((r) => ({...r, org_id: orgId})));
    assertOk(res, 'Failed to insert price_change_log');
  }

  if (diff.inventoryLotItems?.upserts?.length) {
    const res = await supabase
      .from('inventory_lot_items')
      .upsert(diff.inventoryLotItems.upserts.map((r) => ({...r, org_id: orgId})), {onConflict: 'id'});
    assertOk(res, 'Failed to upsert inventory_lot_items');
  }

  // Child-to-parent ordered deletes
  const deleteSteps: Array<[string, string[] | undefined]> = [
    ['inventory_lot_items', diff.inventoryLotItems?.deleteIds],
    ['pending_price_changes', diff.pendingPriceChanges?.deleteIds],
    ['price_rules', diff.priceRules?.deleteIds],
    ['buylist_items', diff.buylistItems?.deleteIds],
    ['buylist_sessions', diff.buylistSessions?.deleteIds],
    ['buylist_payout_rules', diff.buylistPayoutRules?.deleteIds],
    ['sorter_devices', diff.sorterDevices?.deleteIds],
    ['marketplace_sync_queue', diff.syncQueue?.deleteIds],
    ['scan_items', diff.scanItems?.deleteIds],
    ['scan_sessions', diff.scanSessions?.deleteIds],
    ['repricing_proposals', diff.repricingProposals?.deleteIds],
    ['repricing_rules', diff.repricingRules?.deleteIds],
    ['marketplace_listings', diff.marketplaceListings?.deleteIds],
    ['sift_rules', diff.siftRules?.deleteIds],
    ['sift_bins', diff.siftBins?.deleteIds],
    ['sift_rule_sets', diff.siftRuleSets?.deleteIds],
    ['listing_templates', diff.listingTemplates?.deleteIds],
    ['inventory_items', diff.inventoryItems?.deleteIds],
    ['storage_locations', diff.storageLocations?.deleteIds],
    ['chaos_streams', diff.chaosStreams?.deleteIds],
  ];

  for (const [table, ids] of deleteSteps) {
    if (ids && ids.length > 0) {
      const res = await supabase.from(table).delete().eq('org_id', orgId).in('id', ids);
      assertOk(res, `Failed to delete from ${table}`);
    }
  }
}

export async function createOrganizationForCurrentUser(
  name: string,
  slug: string,
  planTier: PlanTier,
  client?: SupabaseClient | null,
): Promise<Organization> {
  const supabase = resolveClient(client);
  if (!supabase) {
    const store = readDemoStore();
    const now = new Date().toISOString();
    const updated: Organization = {
      ...store.organization,
      name: name.trim(),
      slug: slug.trim().toLowerCase(),
      plan_tier: planTier,
      updated_at: now,
    };
    store.organization = updated;
    writeDemoStore(store);
    return updated;
  }

  const res = await supabase.rpc('create_organization_for_current_user', {
    p_name: name,
    p_slug: slug,
    p_plan_tier: planTier,
  });
  assertOk(res, 'Failed to create organization');
  const org = res.data as Organization;
  await ensureOrganizationDefaults(org.id, supabase);
  return org;
}

export async function allocateLocationSlot(
  orgId: string,
  locationId: string,
  client?: SupabaseClient | null,
): Promise<{locationId: string; slotCode: string}> {
  const supabase = resolveClient(client);
  if (!supabase) {
    const store = readDemoStore();
    const allocation = computeNextLocationSlot(store.storageLocations, locationId);
    store.storageLocations = allocation.updatedLocations;
    writeDemoStore(store);
    return {locationId: allocation.targetLocationId, slotCode: allocation.slotCode};
  }

  const res = await supabase.rpc('allocate_location_slot', {
    p_org_id: orgId,
    p_location_id: locationId,
  });
  assertOk(res, 'Failed to allocate location slot');
  const first = Array.isArray(res.data) ? res.data[0] : res.data;
  return {
    locationId: first.location_id as string,
    slotCode: first.slot_code as string,
  };
}

export async function processMarketplaceOrder(
  params: {
    orgId: string;
    platform: OrderPlatform;
    externalOrderId: string;
    buyerName: string;
    subtotal: number;
    shippingAmount: number;
    feeAmount: number;
    totalAmount: number;
    items: Array<{inventoryItemId: string; quantity: number; unitPrice: number}>;
  },
  client?: SupabaseClient | null,
): Promise<Order> {
  const supabase = resolveClient(client);
  if (!supabase) {
    const store = readDemoStore();
    const existing = store.orders.find(
      (o) =>
        o.org_id === params.orgId &&
        o.platform === params.platform &&
        o.external_order_id === params.externalOrderId,
    );
    if (existing) {
      return existing;
    }

    // Validate stock first atomically
    for (const line of params.items) {
      const inv = store.inventoryItems.find((i) => i.id === line.inventoryItemId);
      if (!inv) {
        throw new Error(`Inventory item ${line.inventoryItemId} not found`);
      }
      if (inv.quantity < line.quantity) {
        throw new Error(`Insufficient stock for SKU ${inv.sku}`);
      }
    }

    const now = new Date().toISOString();
    const itemCount = params.items.reduce((sum, l) => sum + Math.max(1, l.quantity), 0);
    const shippingFields = resolveOrderShippingFields({
      platform: params.platform,
      shippingCharged: params.shippingAmount,
      subtotal: params.subtotal,
      itemCount,
      currency: normalizeCurrency(
        store.organization.base_currency ?? store.organization.currency,
        'USD',
      ),
    });
    const order: Order = {
      id: crypto.randomUUID(),
      org_id: params.orgId,
      platform: params.platform,
      external_order_id: params.externalOrderId,
      buyer_name: params.buyerName,
      status: 'paid',
      subtotal: params.subtotal,
      shipping_amount: params.shippingAmount,
      shipping_charged: shippingFields.shipping_charged,
      shipping_cost: shippingFields.shipping_cost,
      shipping_currency: shippingFields.shipping_currency,
      shipping_cost_source: shippingFields.shipping_cost_source,
      fee_amount: params.feeAmount,
      total_amount: params.totalAmount,
      ordered_at: now,
      created_at: now,
      updated_at: now,
    };

    for (const line of params.items) {
      const invIndex = store.inventoryItems.findIndex((i) => i.id === line.inventoryItemId);
      const inv = store.inventoryItems[invIndex];
      const nextQty = inv.quantity - line.quantity;
      store.inventoryItems[invIndex] = {
        ...inv,
        quantity: nextQty,
        status: nextQty === 0 ? 'sold_out' : inv.status,
        updated_at: now,
      };
      store.marketplaceListings = store.marketplaceListings.map((lst) =>
        lst.inventory_item_id === inv.id
          ? {
              ...lst,
              listed_quantity: Math.min(lst.listed_quantity, nextQty),
              status: nextQty === 0 ? 'sold_out' : lst.status,
              updated_at: now,
            }
          : lst,
      );
      store.orderItems.push({
        id: crypto.randomUUID(),
        org_id: params.orgId,
        order_id: order.id,
        inventory_item_id: inv.id,
        sku: inv.sku,
        title: inv.title,
        quantity: line.quantity,
        unit_price: line.unitPrice,
        created_at: now,
      });
    }

    store.orders.unshift(order);
    store.activityLog.unshift({
      id: crypto.randomUUID(),
      org_id: params.orgId,
      actor_user_id: null,
      actor_label: `${params.platform.toUpperCase()} Sync`,
      action: 'order.processed',
      entity_type: 'order',
      entity_id: order.id,
      summary: `Processed ${params.platform} order #${params.externalOrderId}`,
      metadata: {platform: params.platform, total_amount: params.totalAmount},
      created_at: now,
    });
    writeDemoStore(store);
    return order;
  }

  const res = await supabase.rpc('process_marketplace_order', {
    p_org_id: params.orgId,
    p_platform: params.platform,
    p_external_order_id: params.externalOrderId,
    p_buyer_name: params.buyerName,
    p_subtotal: params.subtotal,
    p_shipping_amount: params.shippingAmount,
    p_fee_amount: params.feeAmount,
    p_total_amount: params.totalAmount,
    p_items: params.items.map((item) => ({
      inventory_item_id: item.inventoryItemId,
      quantity: item.quantity,
      unit_price: item.unitPrice,
    })),
  });
  assertOk(res, 'Failed to process marketplace order');
  return res.data as Order;
}

export function isDemoPersistenceActive(): boolean {
  return demoSandboxOverride || !isSupabaseConfigured();
}

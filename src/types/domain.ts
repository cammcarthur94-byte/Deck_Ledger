import type {MarketplaceChannelSettings} from '@/src/lib/marketplaces/settings';

export type PlanTier = 'starter' | 'pro' | 'business' | 'scale';

export type SupportedCurrency = 'CAD' | 'USD' | 'EUR';

export type FxRatesMap = Record<SupportedCurrency, number>;

export type MarketplacePlatform =
  | 'ebay'
  | 'shopify'
  | 'wix'
  | 'square'
  | 'mana_pool'
  | 'woocommerce'
  | 'tcgplayer'
  | 'cardmarket';

export type OrderPlatform = MarketplacePlatform | 'manual';

export interface SubscriptionPlanDefinition {
  tier: PlanTier;
  name: string;
  audience: string;
  monthlyPrice: number;
  annualMonthlyPrice: number;
  limits: {
    seats: string;
    inventoryItems: string;
    monthlyAiScans: string;
    marketplaces: string;
    siftRuleSets: string;
  };
  highlights: string[];
}

export const PAID_SAAS_PLANS: SubscriptionPlanDefinition[] = [
  {
    tier: 'starter',
    name: 'Starter',
    audience: 'For solo sellers & weekend show dealers',
    monthlyPrice: 19,
    annualMonthlyPrice: 15,
    limits: {
      seats: '1 team seat',
      inventoryItems: 'Up to 25,000 active cards',
      monthlyAiScans: '3,000 AI card scans / mo',
      marketplaces: 'All games · 2 live marketplaces',
      siftRuleSets: 'CSV exports & templates for all marketplaces',
    },
    highlights: [
      'QR mobile scanning',
      'CSV Hub (exports & templates for all marketplaces)',
      'Basic storage locations & market repricing',
    ],
  },
  {
    tier: 'pro',
    name: 'Pro',
    audience: 'For active sellers & growing card shops',
    monthlyPrice: 49,
    annualMonthlyPrice: 39,
    limits: {
      seats: '3 team seats',
      inventoryItems: 'Up to 75,000 active cards',
      monthlyAiScans: '8,000 AI card scans / mo',
      marketplaces: 'All games · 4 live marketplaces',
      siftRuleSets: 'Scan & Sift + printable pull sheets',
    },
    highlights: [
      'Scan & Sift bin rules & printable pull sheets',
      'Full CSV Hub presets (TCGplayer, Mana Pool, ManaBox)',
      'Fee-aware repricing across 4 live marketplaces',
    ],
  },
  {
    tier: 'business',
    name: 'Store',
    audience: 'For local game stores & multi-counter shops',
    monthlyPrice: 99,
    annualMonthlyPrice: 79,
    limits: {
      seats: '8 team seats',
      inventoryItems: 'Unlimited active cards',
      monthlyAiScans: '20,000 AI card scans / mo',
      marketplaces: 'All games · All marketplaces',
      siftRuleSets: 'Unlimited Sift rule sets',
    },
    highlights: [
      'Multi-room warehouse slots & bulk repricing floors',
      'Profit/loss analytics & saved CSV mapping profiles',
      'One-click CSV import rollback',
    ],
  },
  {
    tier: 'scale',
    name: 'Scale',
    audience: 'For multi-branch operations & high-volume breakers',
    monthlyPrice: 249,
    annualMonthlyPrice: 199,
    limits: {
      seats: '15 team seats',
      inventoryItems: 'Unlimited (priority DB/CSV)',
      monthlyAiScans: '50,000 AI card scans / mo',
      marketplaces: 'All games · All + priority sync',
      siftRuleSets: 'Unlimited Sift rule sets',
    },
    highlights: [
      'Priority onboarding/migration & multi-branch stock',
      'Fastest sync polling & role-based staff activity logs',
      'Early access: Buylist & Show Mode (Coming Soon)',
    ],
  },
];

export const DEFAULT_CARD_CATEGORIES = [
  'Pokémon',
  'Magic: The Gathering',
  'Yu-Gi-Oh!',
  'Disney Lorcana',
  'One Piece',
  'Riftbound',
  'Dragon Ball Super',
  'Star Wars: Unlimited',
  'Union Arena',
  'Gundam Card Game',
  'Grand Archive',
  'Final Fantasy TCG',
  'Naruto',
  'Flesh and Blood',
  'Digimon',
  'Sports Cards',
] as const;

export type DefaultCardCategory = (typeof DEFAULT_CARD_CATEGORIES)[number];

export type NavSectionKey =
  | 'overview'
  | 'scan_process'
  | 'inventory'
  | 'selling'
  | 'workspace';

export type NavViewId =
  | 'dashboard'
  | 'action_center'
  | 'analytics'
  | 'scanning'
  | 'scan_sift'
  | 'scan_history'
  | 'inventory'
  | 'locations'
  | 'csv_center'
  | 'inventory_cleanup'
  | 'listings'
  | 'listings_new'
  | 'orders'
  | 'buylist'
  | 'price_rules'
  | 'marketplaces'
  | 'activity_log'
  | 'settings'
  | 'pricing'
  | 'help_support';

export interface SidebarNavItem {
  id: NavViewId;
  label: string;
  section: NavSectionKey;
  description: string;
}

export const SIDEBAR_SECTIONS: {
  key: NavSectionKey;
  label: string;
  items: SidebarNavItem[];
}[] = [
  {
    key: 'overview',
    label: 'Overview',
    items: [
      {id: 'dashboard', label: 'Dashboard', section: 'overview', description: 'Live inventory value, active listings, and daily shop summary.'},
      {id: 'action_center', label: 'Action Center', section: 'overview', description: 'Urgent alerts, inventory cleanup, and pending price changes.'},
      {id: 'analytics', label: 'Analytics', section: 'overview', description: 'Sales, profit margins, inventory breakdown, and scan accuracy.'},
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory & Intake',
    items: [
      {id: 'scanning', label: 'Scanning', section: 'inventory', description: 'Scan queue and scan batch history.'},
      {id: 'scan_sift', label: 'Scan & Sift', section: 'inventory', description: 'Automated bin routing, custom sort rules, and high-speed card sifting.'},
      {id: 'buylist', label: 'Buylist & Trade-In', section: 'inventory', description: 'Quote counter trade-ins, print receipts, and add accepted cards to stock.'},
      {id: 'inventory', label: 'Inventory', section: 'inventory', description: 'Searchable catalog of singles, graded slabs, and bulk lots.'},
      {id: 'locations', label: 'Locations', section: 'inventory', description: 'Binders, cabinets, shelf slots, and event kit transfers.'},
      {id: 'csv_center', label: 'CSV Hub', section: 'inventory', description: 'Export shop data, download templates, and import inventory, sales, or locations CSVs.'},
    ],
  },
  {
    key: 'selling',
    label: 'Sales',
    items: [
      {id: 'orders', label: 'Orders', section: 'selling', description: 'Incoming orders, stock updates, and printable pull sheets.'},
      {id: 'listings', label: 'Listings', section: 'selling', description: 'Live offers across your channels with fee and net payout estimates.'},
    ],
  },
  {
    key: 'workspace',
    label: 'Setup',
    items: [
      {id: 'price_rules', label: 'Price Rules', section: 'workspace', description: 'Marketplace fees, pricing rules, and suggested price updates.'},
      {id: 'marketplaces', label: 'Marketplaces', section: 'workspace', description: 'Connected storefronts, listing templates, and sync queue.'},
    ],
  },
];

export const SETTINGS_NAV_ITEM: SidebarNavItem = {
  id: 'settings',
  label: 'Settings',
  section: 'workspace',
  description: 'Shop profile, currency, billing, activity log, and help.',
};

export interface OrgImageSettings {
  photoSourceThreshold?: number;
  watermarkEnabled?: boolean;
  watermarkText?: string;
  watermarkPosition?: 'bottom-right' | 'bottom-left' | 'top-right' | 'center-subtle';
  watermarkOpacity?: number;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  settings?: OrgImageSettings & Record<string, unknown>;
  plan_tier: PlanTier;
  billing_status: 'active' | 'past_due' | 'canceled' | 'trialing';
  currency: string;
  base_currency?: SupportedCurrency;
  fx_buffer_pct?: number;
  fx_rates_json?: FxRatesMap;
  fx_updated_at?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrgMember {
  id: string;
  org_id: string;
  user_id: string;
  role: 'owner' | 'admin' | 'member';
  email?: string;
  display_name?: string;
  created_at: string;
  updated_at: string;
}

export interface ChaosRoutingRules {
  games?: string[];
  minMarket?: number | null;
  maxMarket?: number | null;
  finishes?: string[];
  isGraded?: boolean | null;
  isDefault?: boolean;
}

export interface ChaosStream {
  id: string;
  org_id: string;
  prefix: string;
  name: string;
  current_box_number: number;
  current_box_label?: string;
  current_bin_number: number;
  bin_padding: number;
  max_cards_per_bin: number;
  max_bins_per_box: number | null;
  auto_rollover_box?: boolean;
  routing_rules: ChaosRoutingRules;
  priority: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface StorageLocation {
  id: string;
  org_id: string;
  name: string;
  prefix: string;
  zone: string;
  stream_id?: string | null;
  box_number?: number | null;
  box_label?: string | null;
  bin_number?: number | null;
  is_closed?: boolean;
  pick_sequence?: number;
  slot_capacity?: number | null;
  current_slot_count?: number;
  max_capacity: number;
  last_sequence_num: number;
  next_prefix: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type InventoryStatus = 'in_stock' | 'listed' | 'reserved' | 'sold_out' | 'archived';
export type InventoryItemType = 'single' | 'lot';
export type LotPricingMode = 'flat' | 'percent_of_market' | 'per_card';

export interface InventoryLotItem {
  id: string;
  org_id: string;
  lot_item_id: string;
  component_item_id: string | null;
  quantity: number;
  unit_market_price_snapshot: number | null;
  unit_cost_snapshot: number | null;
  card_name_snapshot: string | null;
  set_name_snapshot: string | null;
  condition_snapshot: string | null;
  created_at: string;
  location_id?: string | null;
  location_name?: string | null;
  location_slot?: string | null;
  pick_sequence?: number | null;
  component_sku?: string | null;
  component_category?: string | null;
  component_quantity?: number | null;
}

export interface InventoryItem {
  id: string;
  org_id: string;
  sku: string;
  internal_sku?: string | null;
  slot_position?: number | null;
  category: string;
  title: string;
  card_name?: string | null;
  set_name: string;
  card_number: string;
  collector_number?: string | null;
  rarity?: string | null;
  condition: string;
  finish: string;
  language?: string | null;
  grading_company: string | null;
  grade_value: string | null;
  quantity: number;
  is_bulk: boolean;
  cost_basis: number;
  purchase_cost?: number | null;
  market_price: number | null;
  market_price_usd?: number | null;
  price_updated_at?: string | null;
  source_currency?: SupportedCurrency;
  list_price: number;
  location_id: string | null;
  location_slot: string | null;
  image_url: string | null;
  scan_image_url?: string | null;
  catalog_image_url?: string | null;
  watermarked_image_url?: string | null;
  listing_image_source?: 'auto' | 'scan' | 'catalog';
  status: InventoryStatus;
  notes: string;
  item_type?: InventoryItemType;
  lot_card_count?: number | null;
  lot_pricing_mode?: LotPricingMode | null;
  lot_config?: Record<string, unknown>;
  tcgplayer_id?: string | null;
  tcgplayer_match_meta?: {
    status?: 'matched' | 'needs_sku_match' | 'ambiguous';
    last_unmatched_sku?: string;
    note?: string;
    updated_at?: string;
  } | null;
  manual_price_override?: boolean;
  exclude_from_listing?: boolean;
  last_repriced_at?: string | null;
  listed_at?: string | null;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface MarketplaceConnectionSafe {
  id: string;
  org_id: string;
  platform: MarketplacePlatform;
  account_label: string;
  external_store_id: string | null;
  status: 'connected' | 'disconnected' | 'error' | 'syncing';
  mode: 'live' | 'simulated';
  token_expires_at: string | null;
  settings?: MarketplaceChannelSettings | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export type PricingSource =
  | 'manual_lock'
  | 'listing_rule'
  | 'segment_rule'
  | 'channel_default'
  | 'global_floor'
  | 'missing_price_hold';

export interface ListingBatch {
  id: string;
  org_id: string;
  created_by?: string | null;
  label: string | null;
  target_channels: MarketplacePlatform[];
  status: 'queued' | 'processing' | 'completed' | 'partial_failure' | 'failed';
  total_jobs: number;
  published_jobs: number;
  failed_jobs: number;
  created_at: string;
  updated_at: string;
}

export interface MarketplaceListing {
  id: string;
  org_id: string;
  inventory_item_id: string;
  connection_id: string | null;
  platform: MarketplacePlatform;
  external_listing_id: string | null;
  status: 'draft' | 'pending' | 'active' | 'paused' | 'ended' | 'error' | 'failed' | 'sold_out';
  currency?: SupportedCurrency;
  listed_price: number;
  listed_quantity: number;
  estimated_fees: number;
  estimated_earnings: number;
  template_id: string | null;
  rendered_title: string | null;
  rendered_description: string | null;
  rendered_payload: Record<string, unknown> | null;
  manual_price_override?: boolean;
  applied_rule_id?: string | null;
  pricing_source?: PricingSource;
  is_price_locked?: boolean;
  expected_rule_price?: number | null;
  last_error?: string | null;
  last_synced_at: string | null;
  // Hydrated from the linked inventory_items row for display; never persisted to marketplace_listings.
  inventory_catalog_image_url?: string | null;
  inventory_scan_image_url?: string | null;
  inventory_watermarked_image_url?: string | null;
  inventory_image_url?: string | null;
  created_at: string;
  updated_at: string;
}

export type OrderStatus =
  | 'pending'
  | 'paid'
  | 'imported'
  | 'picked'
  | 'packed'
  | 'tracking_exported'
  | 'confirmed_shipped'
  | 'shipped'
  | 'needs_attention'
  | 'canceled'
  | 'refunded';

export type ShippingCostSource = 'api_actual' | 'rule_estimate' | 'manual' | 'csv';

export interface Order {
  id: string;
  org_id: string;
  platform: OrderPlatform;
  external_order_id: string;
  buyer_name: string;
  status: OrderStatus;
  subtotal: number;
  shipping_amount: number;
  shipping_charged?: number;
  shipping_cost?: number;
  shipping_currency?: SupportedCurrency;
  shipping_cost_source?: ShippingCostSource;
  shipping_collected?: number;
  shipping_label_cost?: number;
  packaging_cost?: number;
  sales_tax?: number;
  fee_amount: number;
  total_amount: number;
  currency?: SupportedCurrency;
  fx_rate_snapshot?: number | null;
  product_weight_oz?: number | null;
  value_of_products?: number | null;
  tracking_number?: string | null;
  carrier?: string | null;
  shipping_address?: string | null;
  tracking_exported_at?: string | null;
  confirmed_shipped_at?: string | null;
  tracking_export_batch_id?: string | null;
  fulfillment_note?: string | null;
  import_meta?: Record<string, unknown> | null;
  ordered_at: string;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  id: string;
  org_id: string;
  order_id: string;
  inventory_item_id: string | null;
  sku: string;
  title: string;
  quantity: number;
  unit_price: number;
  created_at: string;
}

export interface ActivityLogEntry {
  id: string;
  org_id: string;
  actor_user_id: string | null;
  actor_label: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface PlatformFeeConfig {
  id: string;
  org_id: string;
  platform: MarketplacePlatform;
  currency?: SupportedCurrency;
  percent_fee: number;
  fixed_fee: number;
  created_at: string;
  updated_at: string;
}

export type RepricingStrategy =
  | 'match_market'
  | 'undercut_percent'
  | 'markup_percent'
  | 'margin_floor'
  | 'pct_above'
  | 'pct_below'
  | 'flat_above'
  | 'flat_below'
  | 'fee_offset';

export type RepricingRoundingMode = 'charm' | 'quarter' | 'nearest_dollar' | 'exact';

export interface RepricingRule {
  id: string;
  org_id: string;
  name: string;
  platform: MarketplacePlatform | null;
  platforms?: Array<MarketplacePlatform | 'manual'> | null;
  category: string | null;
  set_filter?: string | null;
  condition_filter?: string | null;
  language_filter?: string | null;
  min_market_price?: number | null;
  max_market_price?: number | null;
  skip_non_english?: boolean;
  strategy: RepricingStrategy;
  adjustment_value: number;
  fee_percent_override?: number | null;
  fixed_fee_override?: number | null;
  min_margin_percent: number;
  floor_price: number;
  ceiling_price?: number | null;
  rounding_mode?: RepricingRoundingMode;
  priority?: number;
  auto_apply: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface RepricingProposal {
  id: string;
  org_id: string;
  rule_id: string | null;
  listing_id: string;
  inventory_item_id: string;
  platform: MarketplacePlatform;
  current_price: number;
  proposed_price: number;
  estimated_fees: number;
  estimated_earnings: number;
  status: 'pending' | 'approved' | 'rejected' | 'applied';
  reason: string;
  created_at: string;
  updated_at: string;
}

export interface SiftRuleSet {
  id: string;
  org_id: string;
  name: string;
  description: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface SiftBin {
  id: string;
  org_id: string;
  rule_set_id: string | null;
  name: string;
  bin_code: string;
  sorter_bin_code?: string | null;
  destination_location_id: string | null;
  is_system_locked: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface SorterDevice {
  id: string;
  org_id: string;
  name: string;
  token_hash: string;
  is_active: boolean;
  default_session_id: string | null;
  last_seen_at: string | null;
  created_at: string;
}

export type SiftMatchMode = 'all' | 'any';

export type SiftConditionField =
  | 'category'
  | 'market_price'
  | 'rarity'
  | 'condition'
  | 'finish'
  | 'set_name'
  | 'is_foil';

export type SiftConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'gte'
  | 'lte'
  | 'gt'
  | 'lt'
  | 'in';

export interface SiftCondition {
  field: SiftConditionField;
  operator: SiftConditionOperator;
  value: string | number | boolean | string[];
}

export type SiftCumulativeAction =
  | 'route_to_bin'
  | 'mark_bulk'
  | 'list_immediately'
  | 'tag_high_value'
  | 'tag_needs_sleeve';

export interface SiftRule {
  id: string;
  org_id: string;
  rule_set_id: string;
  target_bin_id: string;
  priority: number;
  name?: string;
  match_mode?: SiftMatchMode;
  conditions?: SiftCondition[];
  cumulative_actions?: SiftCumulativeAction[];
  category: string | null;
  min_market_price: number | null;
  max_market_price: number | null;
  condition_in: string[] | null;
  is_foil: boolean | null;
  action: 'route_to_bin' | 'list_immediately' | 'bulk_box' | 'manual_review';
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type ScanSessionStatus = 'open' | 'closed';
export type ScanSessionCloseReason = 'completed' | 'manual_end';

export interface ScanSession {
  id: string;
  org_id: string;
  created_by: string | null;
  name: string;
  mode: 'scan' | 'scan_and_sift';
  rule_set_id: string | null;
  mobile_token_hash: string | null;
  mobile_token_expires_at: string | null;
  is_active: boolean;
  status?: ScanSessionStatus;
  closed_at?: string | null;
  close_reason?: ScanSessionCloseReason | null;
  deleted_at?: string | null;
  total_scanned: number;
  created_at: string;
  updated_at: string;
}

export interface ScanItem {
  id: string;
  org_id: string;
  session_id: string;
  batch_id?: string | null;
  inventory_item_id: string | null;
  assigned_bin_id: string | null;
  category: string;
  title: string;
  card_name?: string | null;
  set_name: string;
  card_number: string;
  collector_number?: string | null;
  rarity?: string | null;
  condition: string;
  confidence: number;
  estimated_price: number;
  status:
    | 'pending'
    | 'confirmed'
    | 'manual_review'
    | 'committed'
    | 'dismissed'
    | 'processing'
    | 'matched'
    | 'needs_review'
    | 'failed';
  diagnostic_reason?: string | null;
  visualTieBreakerUsed?: boolean;
  visualTieBreakerReason?: string | null;
  event_fingerprint?: string | null;
  raw_ai_payload: Record<string, unknown>;
  image_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface ListingTemplate {
  id: string;
  org_id: string;
  platform: MarketplacePlatform;
  name: string;
  is_default: boolean;
  title_template: string;
  description_template: string;
  tags_template: string;
  category_config: Record<string, unknown>;
  condition_mapping: Record<string, string>;
  shipping_config: Record<string, unknown>;
  platform_attributes: Record<string, unknown>;
  payload_template: Record<string, unknown>;
  max_title_length: number;
  created_at: string;
  updated_at: string;
}

export type ConnectionHealthLabel =
  | 'Live Connected'
  | 'Simulated'
  | 'Missing Key'
  | 'Auth Error';

export interface MarketplaceConnectionHealth {
  platform: MarketplacePlatform;
  badge: ConnectionHealthLabel;
  mode: 'live' | 'simulated';
  message: string;
  checkedAt: string;
}

export interface MarketplaceSyncQueueItem {
  id: string;
  org_id: string;
  connection_id: string | null;
  listing_id: string | null;
  batch_id?: string | null;
  idempotency_key?: string | null;
  platform: MarketplacePlatform;
  operation: 'publish_listing' | 'update_price' | 'sync_quantity' | 'end_listing' | 'pull_orders';
  payload: Record<string, unknown>;
  status: 'queued' | 'processing' | 'succeeded' | 'retrying' | 'dead_letter';
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export type BuylistCondition = 'NM' | 'LP' | 'MP' | 'HP' | 'DMG';

export type BuylistConditionMultipliers = Record<BuylistCondition, number>;

export type BuylistPayoutType = 'cash' | 'store_credit' | 'split';

export type BuylistSessionStatus = 'draft' | 'quoted' | 'accepted' | 'cancelled';

export type BuylistItemStatus = 'pending' | 'accepted' | 'declined';

export interface BuylistPayoutRule {
  id: string;
  org_id: string;
  name: string;
  priority: number;
  game: string | null;
  min_market_price: number | null;
  max_market_price: number | null;
  cash_pct: number;
  credit_pct: number;
  condition_multipliers: BuylistConditionMultipliers;
  min_payout: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface BuylistSession {
  id: string;
  org_id: string;
  reference_code: string;
  customer_name: string;
  customer_email: string;
  payout_type: BuylistPayoutType;
  status: BuylistSessionStatus;
  total_market_value: number;
  total_cash_offer: number;
  total_credit_offer: number;
  final_payout_amount: number;
  split_cash_amount?: number | null;
  notes: string;
  accepted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BuylistItem {
  id: string;
  org_id: string;
  session_id: string;
  game: string;
  card_name: string;
  set_name: string;
  set_code: string;
  collector_number: string;
  rarity: string;
  finish: string;
  condition: BuylistCondition;
  quantity: number;
  market_price: number | null;
  cash_offer: number | null;
  credit_offer: number | null;
  manual_offer_override: boolean;
  status: BuylistItemStatus;
  inventory_item_id: string | null;
  scan_item_id: string | null;
  created_at: string;
  updated_at: string;
}

export type PriceRuleTriggerType = 'aging_unsold' | 'market_delta_pct' | 'market_drift';
export type PriceRuleApprovalMode = 'queue' | 'auto';

export interface PriceRuleScope {
  games?: string[];
  set_names?: string[];
  rarities?: string[];
  conditions?: string[];
  min_market_price?: number | null;
  max_market_price?: number | null;
  exclude_bulk?: boolean;
}

export interface AgingUnsoldTier {
  days: number;
  adjustment_type: 'pct_vs_market' | 'flat_vs_market';
  value: number;
}

export interface AgingUnsoldTriggerConfig {
  tiers: AgingUnsoldTier[];
  base?: 'market_price' | 'initial_list_price';
}

export interface MarketDeltaTriggerConfig {
  direction: 'down' | 'up' | 'both';
  threshold_pct: number;
  action: 'match_market' | 'pct_vs_market';
  value?: number;
}

export interface MarketDriftTriggerConfig {
  threshold_pct: number;
  action: 'match_market' | 'pct_vs_market';
  value?: number;
}

export interface PriceRuleGuardrails {
  min_price_floor?: number | null;
  min_margin_over_cost_pct?: number | null;
  max_single_drop_pct?: number | null;
  cooldown_days?: number | null;
  min_delta_amount?: number | null;
  min_delta_pct?: number | null;
  rounding_mode?: 'nickel' | 'charm' | 'exact';
}

export interface PriceRule {
  id: string;
  org_id: string;
  name: string;
  is_active: boolean;
  priority: number;
  trigger_type: PriceRuleTriggerType;
  scope: PriceRuleScope;
  trigger_config: AgingUnsoldTriggerConfig | MarketDeltaTriggerConfig | MarketDriftTriggerConfig;
  approval_mode: PriceRuleApprovalMode;
  guardrails: PriceRuleGuardrails;
  created_at: string;
  updated_at: string;
}

export interface PendingPriceChange {
  id: string;
  org_id: string;
  inventory_item_id: string;
  rule_id: string;
  old_price: number;
  proposed_price: number;
  market_price_at_eval: number | null;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'applied';
  reviewed_at: string | null;
  created_at: string;
}

export interface PriceChangeLogEntry {
  id: string;
  org_id: string;
  inventory_item_id: string;
  rule_id: string | null;
  old_price: number;
  new_price: number;
  reason: string;
  applied_by: 'rule_auto' | 'user_approved';
  applied_at: string;
}

export interface TenantWorkspace {
  organization: Organization;
  members: OrgMember[];
  storageLocations: StorageLocation[];
  chaosStreams?: ChaosStream[];
  inventoryItems: InventoryItem[];
  inventoryLotItems?: InventoryLotItem[];
  inventoryTotalCount?: number;
  marketplaceConnections: MarketplaceConnectionSafe[];
  marketplaceListings: MarketplaceListing[];
  orders: Order[];
  orderItems: OrderItem[];
  activityLog: ActivityLogEntry[];
  platformFeeConfigs: PlatformFeeConfig[];
  repricingRules: RepricingRule[];
  repricingProposals: RepricingProposal[];
  priceRules?: PriceRule[];
  pendingPriceChanges?: PendingPriceChange[];
  priceChangeLogs?: PriceChangeLogEntry[];
  siftRuleSets: SiftRuleSet[];
  siftBins: SiftBin[];
  siftRules: SiftRule[];
  scanSessions: ScanSession[];
  scanItems: ScanItem[];
  listingTemplates: ListingTemplate[];
  listingBatches?: ListingBatch[];
  syncQueue: MarketplaceSyncQueueItem[];
  sorterDevices: SorterDevice[];
  buylistPayoutRules: BuylistPayoutRule[];
  buylistSessions: BuylistSession[];
  buylistItems: BuylistItem[];
  customCategories: string[];
  billing?: import('@/src/lib/billing/plans').OrgBillingRecord;
}

export interface WorkspaceDiff {
  organization?: Organization;
  storageLocations?: {upserts?: StorageLocation[]; deleteIds?: string[]};
  chaosStreams?: {upserts?: ChaosStream[]; deleteIds?: string[]};
  siftRuleSets?: {upserts?: SiftRuleSet[]; deleteIds?: string[]};
  siftBins?: {upserts?: SiftBin[]; deleteIds?: string[]};
  siftRules?: {upserts?: SiftRule[]; deleteIds?: string[]};
  platformFeeConfigs?: {upserts?: PlatformFeeConfig[]};
  listingTemplates?: {upserts?: ListingTemplate[]; deleteIds?: string[]};
  inventoryItems?: {upserts?: InventoryItem[]; deleteIds?: string[]};
  inventoryLotItems?: {upserts?: InventoryLotItem[]; deleteIds?: string[]};
  marketplaceConnections?: {upserts?: MarketplaceConnectionSafe[]; deleteIds?: string[]};
  marketplaceListings?: {upserts?: MarketplaceListing[]; deleteIds?: string[]};
  repricingRules?: {upserts?: RepricingRule[]; deleteIds?: string[]};
  repricingProposals?: {upserts?: RepricingProposal[]; deleteIds?: string[]};
  priceRules?: {upserts?: PriceRule[]; deleteIds?: string[]};
  pendingPriceChanges?: {upserts?: PendingPriceChange[]; deleteIds?: string[]};
  priceChangeLogs?: {inserts?: PriceChangeLogEntry[]};
  scanSessions?: {upserts?: ScanSession[]; deleteIds?: string[]};
  scanItems?: {upserts?: ScanItem[]; deleteIds?: string[]};
  orders?: {upserts?: Order[]};
  orderItems?: {upserts?: OrderItem[]};
  listingBatches?: {upserts?: ListingBatch[]; deleteIds?: string[]};
  syncQueue?: {upserts?: MarketplaceSyncQueueItem[]; deleteIds?: string[]};
  sorterDevices?: {upserts?: SorterDevice[]; deleteIds?: string[]};
  buylistPayoutRules?: {upserts?: BuylistPayoutRule[]; deleteIds?: string[]};
  buylistSessions?: {upserts?: BuylistSession[]; deleteIds?: string[]};
  buylistItems?: {upserts?: BuylistItem[]; deleteIds?: string[]};
  activityLog?: {inserts?: ActivityLogEntry[]};
}

-- ============================================================================
-- DeckLedger Hosted Supabase Setup & Schema Upgrade Script
-- ============================================================================
-- Safe to run multiple times (100% idempotent & non-destructive).
-- Preserves all existing tables, columns, and data while adding any missing
-- DeckLedger tables, columns, RPC functions, RLS policies, private card-photos
-- Storage bucket, Realtime streams, and refreshing the API schema cache.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Helper trigger function for updated_at
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Core multi-tenant tables (CREATE IF NOT EXISTS + ADD COLUMN IF NOT EXISTS)
-- ----------------------------------------------------------------------------

-- 2.1 organizations
CREATE TABLE IF NOT EXISTS public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  plan_tier text NOT NULL DEFAULT 'starter',
  billing_status text NOT NULL DEFAULT 'active',
  currency text NOT NULL DEFAULT 'CAD',
  base_currency text NOT NULL DEFAULT 'CAD',
  fx_buffer_pct numeric(5,2) NOT NULL DEFAULT 2.00,
  fx_rates_json jsonb NOT NULL DEFAULT '{"USD": 1, "CAD": 1.38, "EUR": 0.92}'::jsonb,
  fx_updated_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT 'My Card Shop',
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS plan_tier text NOT NULL DEFAULT 'starter',
  ADD COLUMN IF NOT EXISTS billing_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'CAD',
  ADD COLUMN IF NOT EXISTS base_currency text NOT NULL DEFAULT 'CAD',
  ADD COLUMN IF NOT EXISTS fx_buffer_pct numeric(5,2) NOT NULL DEFAULT 2.00,
  ADD COLUMN IF NOT EXISTS fx_rates_json jsonb NOT NULL DEFAULT '{"USD": 1, "CAD": 1.38, "EUR": 0.92}'::jsonb,
  ADD COLUMN IF NOT EXISTS fx_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.organizations
SET slug = lower(regexp_replace(coalesce(nullif(trim(name), ''), 'shop'), '[^a-zA-Z0-9]+', '-', 'g')) || '-' || left(id::text, 8)
WHERE slug IS NULL OR trim(slug) = '';

UPDATE public.organizations
SET base_currency = CASE
  WHEN upper(coalesce(currency, '')) IN ('CAD', 'USD', 'EUR') THEN upper(currency)
  ELSE 'CAD'
END
WHERE base_currency IS NULL OR trim(base_currency) = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_slug_unique ON public.organizations (slug);

DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.organizations'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) ILIKE '%plan_tier%' OR pg_get_constraintdef(oid) ILIKE '%billing_status%')
  LOOP
    EXECUTE format('ALTER TABLE public.organizations DROP CONSTRAINT %I', v_con.conname);
  END LOOP;

  ALTER TABLE public.organizations
    ADD CONSTRAINT organizations_plan_tier_check
    CHECK (plan_tier IN ('starter', 'pro', 'business')) NOT VALID;

  ALTER TABLE public.organizations
    ADD CONSTRAINT organizations_billing_status_check
    CHECK (billing_status IN ('active', 'past_due', 'canceled', 'trialing')) NOT VALID;
END $$;

-- 2.2 org_members
CREATE TABLE IF NOT EXISTS public.org_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);

ALTER TABLE public.org_members
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'member',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_members_org_user_unique ON public.org_members (org_id, user_id);
CREATE INDEX IF NOT EXISTS idx_org_members_user_id ON public.org_members (user_id);

-- 2.3 storage_locations
CREATE TABLE IF NOT EXISTS public.storage_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT 'Singles Cabinet',
  prefix text NOT NULL,
  zone text NOT NULL DEFAULT 'Main',
  max_capacity integer NOT NULL DEFAULT 50 CHECK (max_capacity > 0),
  last_sequence_num integer NOT NULL DEFAULT 0 CHECK (last_sequence_num >= 0),
  next_prefix text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, prefix)
);

ALTER TABLE public.storage_locations
  ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT 'Singles Cabinet',
  ADD COLUMN IF NOT EXISTS prefix text NOT NULL DEFAULT 'A',
  ADD COLUMN IF NOT EXISTS zone text NOT NULL DEFAULT 'Main',
  ADD COLUMN IF NOT EXISTS max_capacity integer NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS last_sequence_num integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_prefix text,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_storage_locations_org_prefix_unique ON public.storage_locations (org_id, prefix);

-- 2.4 inventory_items
CREATE TABLE IF NOT EXISTS public.inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  sku text NOT NULL,
  category text NOT NULL DEFAULT 'Pokémon',
  title text NOT NULL DEFAULT '',
  set_name text NOT NULL DEFAULT '',
  card_number text NOT NULL DEFAULT '',
  condition text NOT NULL DEFAULT 'NM',
  finish text NOT NULL DEFAULT 'Regular',
  grading_company text,
  grade_value text,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  is_bulk boolean NOT NULL DEFAULT false,
  cost_basis numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (cost_basis >= 0),
  purchase_cost numeric(12,2),
  market_price numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (market_price >= 0),
  market_price_usd numeric(10,2),
  source_currency text NOT NULL DEFAULT 'USD',
  list_price numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (list_price >= 0),
  location_id uuid REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  location_slot text,
  image_url text,
  status text NOT NULL DEFAULT 'in_stock',
  notes text NOT NULL DEFAULT '',
  manual_price_override boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, sku)
);

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS sku text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'Pokémon',
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS set_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS card_number text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS condition text NOT NULL DEFAULT 'NM',
  ADD COLUMN IF NOT EXISTS finish text NOT NULL DEFAULT 'Regular',
  ADD COLUMN IF NOT EXISTS grading_company text,
  ADD COLUMN IF NOT EXISTS grade_value text,
  ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_bulk boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cost_basis numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS purchase_cost numeric(12,2),
  ADD COLUMN IF NOT EXISTS market_price numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS market_price_usd numeric(10,2),
  ADD COLUMN IF NOT EXISTS source_currency text NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS list_price numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS location_slot text,
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'in_stock',
  ADD COLUMN IF NOT EXISTS notes text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS manual_price_override boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.inventory_items SET purchase_cost = cost_basis WHERE purchase_cost IS NULL;
UPDATE public.inventory_items SET market_price_usd = market_price WHERE market_price_usd IS NULL AND market_price IS NOT NULL AND market_price > 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_items_org_sku_unique ON public.inventory_items (org_id, sku);
CREATE INDEX IF NOT EXISTS idx_inventory_items_org_category ON public.inventory_items (org_id, category);
CREATE INDEX IF NOT EXISTS idx_inventory_items_org_status ON public.inventory_items (org_id, status);

-- 2.5 marketplace_connections
CREATE TABLE IF NOT EXISTS public.marketplace_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  account_label text NOT NULL DEFAULT '',
  external_store_id text,
  status text NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected', 'error', 'syncing')),
  mode text NOT NULL DEFAULT 'simulated' CHECK (mode IN ('live', 'simulated')),
  encrypted_access_token text,
  encrypted_refresh_token text,
  encrypted_webhook_secret text,
  token_expires_at timestamptz,
  key_version integer NOT NULL DEFAULT 1,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, platform)
);

ALTER TABLE public.marketplace_connections
  ADD COLUMN IF NOT EXISTS account_label text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS external_store_id text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'disconnected',
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'simulated',
  ADD COLUMN IF NOT EXISTS encrypted_access_token text,
  ADD COLUMN IF NOT EXISTS encrypted_refresh_token text,
  ADD COLUMN IF NOT EXISTS encrypted_webhook_secret text,
  ADD COLUMN IF NOT EXISTS token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS key_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_marketplace_connections_org_platform_unique ON public.marketplace_connections (org_id, platform);

-- 2.6 listing_templates
CREATE TABLE IF NOT EXISTS public.listing_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  name text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  title_template text NOT NULL DEFAULT '{{title}}',
  description_template text NOT NULL DEFAULT '',
  tags_template text NOT NULL DEFAULT '',
  category_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  condition_mapping jsonb NOT NULL DEFAULT '{"NM":"NM","LP":"LP","MP":"MP","HP":"HP","DMG":"DMG"}'::jsonb,
  shipping_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  platform_attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload_template jsonb NOT NULL DEFAULT '{}'::jsonb,
  max_title_length integer NOT NULL DEFAULT 100 CHECK (max_title_length > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.listing_templates
  ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS title_template text NOT NULL DEFAULT '{{title}}',
  ADD COLUMN IF NOT EXISTS description_template text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tags_template text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS condition_mapping jsonb NOT NULL DEFAULT '{"NM":"NM","LP":"LP","MP":"MP","HP":"HP","DMG":"DMG"}'::jsonb,
  ADD COLUMN IF NOT EXISTS shipping_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS platform_attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS payload_template jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS max_title_length integer NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_listing_templates_one_default_per_platform
  ON public.listing_templates (org_id, platform)
  WHERE is_default = true;

-- 2.7 marketplace_listings
CREATE TABLE IF NOT EXISTS public.marketplace_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  connection_id uuid REFERENCES public.marketplace_connections(id) ON DELETE SET NULL,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  external_listing_id text,
  status text NOT NULL DEFAULT 'draft',
  listed_price numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (listed_price >= 0),
  listed_quantity integer NOT NULL DEFAULT 0 CHECK (listed_quantity >= 0),
  estimated_fees numeric(12,2) NOT NULL DEFAULT 0.00,
  estimated_earnings numeric(12,2) NOT NULL DEFAULT 0.00,
  currency text NOT NULL DEFAULT 'USD',
  manual_price_override boolean NOT NULL DEFAULT false,
  template_id uuid REFERENCES public.listing_templates(id) ON DELETE SET NULL,
  rendered_title text,
  rendered_description text,
  rendered_payload jsonb,
  last_error text,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, inventory_item_id, platform)
);

ALTER TABLE public.marketplace_listings
  ADD COLUMN IF NOT EXISTS connection_id uuid REFERENCES public.marketplace_connections(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS external_listing_id text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS listed_price numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS listed_quantity integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS estimated_fees numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS estimated_earnings numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS manual_price_override boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS template_id uuid REFERENCES public.listing_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rendered_title text,
  ADD COLUMN IF NOT EXISTS rendered_description text,
  ADD COLUMN IF NOT EXISTS rendered_payload jsonb,
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_marketplace_listings_org_item_platform_unique
  ON public.marketplace_listings (org_id, inventory_item_id, platform);
CREATE INDEX IF NOT EXISTS idx_marketplace_listings_org_platform
  ON public.marketplace_listings (org_id, platform);
CREATE INDEX IF NOT EXISTS idx_marketplace_listings_org_currency
  ON public.marketplace_listings (org_id, currency);

-- 2.8 orders & order_items
CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'manual')),
  external_order_id text NOT NULL,
  buyer_name text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  subtotal numeric(12,2) NOT NULL DEFAULT 0.00,
  shipping_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  fee_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  total_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  ordered_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, platform, external_order_id)
);

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS buyer_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS subtotal numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS shipping_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS fee_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS total_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS ordered_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_org_platform_ext_unique ON public.orders (org_id, platform, external_order_id);
CREATE INDEX IF NOT EXISTS idx_orders_org_ordered_at ON public.orders (org_id, ordered_at DESC);

CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  sku text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT '',
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL DEFAULT 0.00,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sku text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS unit_price numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- 2.9 activity_log
CREATE TABLE IF NOT EXISTS public.activity_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_label text NOT NULL DEFAULT 'System',
  action text NOT NULL DEFAULT '',
  entity_type text NOT NULL DEFAULT '',
  entity_id text,
  summary text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.activity_log
  ADD COLUMN IF NOT EXISTS actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS actor_label text NOT NULL DEFAULT 'System',
  ADD COLUMN IF NOT EXISTS action text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS entity_type text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS entity_id text,
  ADD COLUMN IF NOT EXISTS summary text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_activity_log_org_created_at ON public.activity_log (org_id, created_at DESC);

-- 2.10 platform_fee_configs, repricing_rules, repricing_proposals
CREATE TABLE IF NOT EXISTS public.platform_fee_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  percent_fee numeric(6,4) NOT NULL DEFAULT 0.0000 CHECK (percent_fee >= 0),
  fixed_fee numeric(10,2) NOT NULL DEFAULT 0.00 CHECK (fixed_fee >= 0),
  currency text NOT NULL DEFAULT 'USD',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, platform)
);

ALTER TABLE public.platform_fee_configs
  ADD COLUMN IF NOT EXISTS percent_fee numeric(6,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN IF NOT EXISTS fixed_fee numeric(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_fee_configs_org_platform_unique ON public.platform_fee_configs (org_id, platform);

CREATE TABLE IF NOT EXISTS public.repricing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT 'Pricing Rule',
  platform text CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  category text,
  strategy text NOT NULL DEFAULT 'pct_below',
  adjustment_value numeric(10,2) NOT NULL DEFAULT 0.00,
  min_margin_percent numeric(6,2) NOT NULL DEFAULT 10.00,
  floor_price numeric(12,2) NOT NULL DEFAULT 0.99 CHECK (floor_price >= 0),
  ceiling_price numeric(12,2),
  rounding_mode text NOT NULL DEFAULT 'charm',
  auto_apply boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.repricing_rules
  ADD COLUMN IF NOT EXISTS platform text,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS strategy text NOT NULL DEFAULT 'pct_below',
  ADD COLUMN IF NOT EXISTS adjustment_value numeric(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS min_margin_percent numeric(6,2) NOT NULL DEFAULT 10.00,
  ADD COLUMN IF NOT EXISTS floor_price numeric(12,2) NOT NULL DEFAULT 0.99,
  ADD COLUMN IF NOT EXISTS ceiling_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS rounding_mode text NOT NULL DEFAULT 'charm',
  ADD COLUMN IF NOT EXISTS auto_apply boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.repricing_rules'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%strategy%'
  LOOP
    EXECUTE format('ALTER TABLE public.repricing_rules DROP CONSTRAINT %I', v_con.conname);
  END LOOP;

  ALTER TABLE public.repricing_rules
    ADD CONSTRAINT repricing_rules_strategy_check
    CHECK (strategy IN ('match_market', 'undercut_percent', 'markup_percent', 'margin_floor', 'pct_above', 'pct_below', 'flat_above', 'flat_below')) NOT VALID;
END $$;

CREATE TABLE IF NOT EXISTS public.repricing_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  rule_id uuid REFERENCES public.repricing_rules(id) ON DELETE SET NULL,
  listing_id uuid NOT NULL REFERENCES public.marketplace_listings(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  platform text NOT NULL DEFAULT 'ebay',
  current_price numeric(12,2) NOT NULL DEFAULT 0.00,
  proposed_price numeric(12,2) NOT NULL DEFAULT 0.00,
  estimated_fees numeric(12,2) NOT NULL DEFAULT 0.00,
  estimated_earnings numeric(12,2) NOT NULL DEFAULT 0.00,
  status text NOT NULL DEFAULT 'pending',
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.repricing_proposals
  ADD COLUMN IF NOT EXISTS rule_id uuid REFERENCES public.repricing_rules(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'ebay',
  ADD COLUMN IF NOT EXISTS current_price numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS proposed_price numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS estimated_fees numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS estimated_earnings numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- 2.11 sift_rule_sets, sift_bins, sift_rules, scan_sessions, scan_items
CREATE TABLE IF NOT EXISTS public.sift_rule_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.sift_rule_sets
  ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.sift_bins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  rule_set_id uuid REFERENCES public.sift_rule_sets(id) ON DELETE CASCADE,
  name text NOT NULL,
  bin_code text NOT NULL DEFAULT 'BIN-01',
  sorter_bin_code text,
  destination_location_id uuid REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  is_system_locked boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

ALTER TABLE public.sift_bins
  ADD COLUMN IF NOT EXISTS rule_set_id uuid REFERENCES public.sift_rule_sets(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS bin_code text NOT NULL DEFAULT 'BIN-01',
  ADD COLUMN IF NOT EXISTS sorter_bin_code text,
  ADD COLUMN IF NOT EXISTS destination_location_id uuid REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_system_locked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_sift_bins_org_name_unique ON public.sift_bins (org_id, name);

UPDATE public.sift_bins
SET sorter_bin_code = 'BIN_MANUAL'
WHERE (is_system_locked = true OR name = 'Manual Review')
  AND (sorter_bin_code IS NULL OR trim(sorter_bin_code) = '');

CREATE TABLE IF NOT EXISTS public.sift_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  rule_set_id uuid NOT NULL REFERENCES public.sift_rule_sets(id) ON DELETE CASCADE,
  target_bin_id uuid NOT NULL REFERENCES public.sift_bins(id) ON DELETE CASCADE,
  priority integer NOT NULL DEFAULT 100,
  category text,
  min_market_price numeric(12,2),
  max_market_price numeric(12,2),
  condition_in text[],
  is_foil boolean,
  action text NOT NULL DEFAULT 'route_to_bin',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.sift_rules
  ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS min_market_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS max_market_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS condition_in text[],
  ADD COLUMN IF NOT EXISTS is_foil boolean,
  ADD COLUMN IF NOT EXISTS action text NOT NULL DEFAULT 'route_to_bin',
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.scan_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name text NOT NULL DEFAULT 'Scan Session',
  mode text NOT NULL DEFAULT 'scan',
  rule_set_id uuid REFERENCES public.sift_rule_sets(id) ON DELETE SET NULL,
  mobile_token_hash text,
  mobile_token_expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  total_scanned integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.scan_sessions
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'scan',
  ADD COLUMN IF NOT EXISTS rule_set_id uuid REFERENCES public.sift_rule_sets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mobile_token_hash text,
  ADD COLUMN IF NOT EXISTS mobile_token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS total_scanned integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.scan_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.scan_sessions(id) ON DELETE CASCADE,
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  assigned_bin_id uuid REFERENCES public.sift_bins(id) ON DELETE SET NULL,
  category text NOT NULL DEFAULT 'Pokémon',
  title text NOT NULL DEFAULT '',
  set_name text NOT NULL DEFAULT '',
  card_number text NOT NULL DEFAULT '',
  condition text NOT NULL DEFAULT 'NM',
  confidence numeric(5,4) NOT NULL DEFAULT 0.0000,
  estimated_price numeric(12,2) NOT NULL DEFAULT 0.00,
  status text NOT NULL DEFAULT 'pending',
  raw_ai_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  image_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.scan_items
  ADD COLUMN IF NOT EXISTS inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_bin_id uuid REFERENCES public.sift_bins(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'Pokémon',
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS set_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS card_number text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS condition text NOT NULL DEFAULT 'NM',
  ADD COLUMN IF NOT EXISTS confidence numeric(5,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN IF NOT EXISTS estimated_price numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS raw_ai_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- 2.12 marketplace_webhook_events & marketplace_sync_queue
CREATE TABLE IF NOT EXISTS public.marketplace_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  external_event_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  processing_status text NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received', 'processed', 'ignored', 'failed')),
  error_message text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (platform, external_event_id)
);

CREATE TABLE IF NOT EXISTS public.marketplace_sync_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  connection_id uuid REFERENCES public.marketplace_connections(id) ON DELETE CASCADE,
  listing_id uuid REFERENCES public.marketplace_listings(id) ON DELETE SET NULL,
  platform text NOT NULL DEFAULT 'ebay',
  operation text NOT NULL DEFAULT 'publish_listing',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.marketplace_sync_queue
  ADD COLUMN IF NOT EXISTS connection_id uuid REFERENCES public.marketplace_connections(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS listing_id uuid REFERENCES public.marketplace_listings(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'ebay',
  ADD COLUMN IF NOT EXISTS operation text NOT NULL DEFAULT 'publish_listing',
  ADD COLUMN IF NOT EXISTS payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'queued',
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_marketplace_sync_queue_pending
  ON public.marketplace_sync_queue (status, next_attempt_at)
  WHERE status IN ('queued', 'retrying');

-- 2.13 sorter_devices
CREATE TABLE IF NOT EXISTS public.sorter_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  default_session_id uuid REFERENCES public.scan_sessions(id) ON DELETE SET NULL,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sorter_devices_org_active ON public.sorter_devices (org_id, is_active);
CREATE INDEX IF NOT EXISTS idx_sorter_devices_token_hash ON public.sorter_devices (token_hash);

-- 2.14 Buylist & Trade-In tables
CREATE TABLE IF NOT EXISTS public.buylist_payout_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  priority integer NOT NULL DEFAULT 100,
  game text,
  min_market_price numeric(12,2) CHECK (min_market_price IS NULL OR min_market_price >= 0),
  max_market_price numeric(12,2) CHECK (max_market_price IS NULL OR max_market_price >= 0),
  cash_pct numeric(5,2) NOT NULL DEFAULT 50.00 CHECK (cash_pct >= 0 AND cash_pct <= 200),
  credit_pct numeric(5,2) NOT NULL DEFAULT 65.00 CHECK (credit_pct >= 0 AND credit_pct <= 200),
  condition_multipliers jsonb NOT NULL DEFAULT '{"NM": 1.0, "LP": 0.85, "MP": 0.70, "HP": 0.50, "DMG": 0.25}'::jsonb,
  min_payout numeric(10,2) NOT NULL DEFAULT 0.00 CHECK (min_payout >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_buylist_payout_rules_org_priority
  ON public.buylist_payout_rules (org_id, is_active, priority);

CREATE TABLE IF NOT EXISTS public.buylist_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  reference_code text NOT NULL,
  customer_name text NOT NULL DEFAULT '',
  customer_email text NOT NULL DEFAULT '',
  payout_type text NOT NULL DEFAULT 'store_credit' CHECK (payout_type IN ('cash', 'store_credit', 'split')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'quoted', 'accepted', 'cancelled')),
  total_market_value numeric(12,2) NOT NULL DEFAULT 0.00,
  total_cash_offer numeric(12,2) NOT NULL DEFAULT 0.00,
  total_credit_offer numeric(12,2) NOT NULL DEFAULT 0.00,
  final_payout_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  split_cash_amount numeric(12,2),
  notes text NOT NULL DEFAULT '',
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, reference_code)
);

CREATE INDEX IF NOT EXISTS idx_buylist_sessions_org_status
  ON public.buylist_sessions (org_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.buylist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.buylist_sessions(id) ON DELETE CASCADE,
  game text NOT NULL DEFAULT 'Pokémon',
  card_name text NOT NULL,
  set_name text NOT NULL DEFAULT '',
  set_code text NOT NULL DEFAULT '',
  collector_number text NOT NULL DEFAULT '',
  rarity text NOT NULL DEFAULT '',
  finish text NOT NULL DEFAULT 'Regular',
  condition text NOT NULL DEFAULT 'NM' CHECK (condition IN ('NM', 'LP', 'MP', 'HP', 'DMG')),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  market_price numeric(12,2) CHECK (market_price IS NULL OR market_price >= 0),
  cash_offer numeric(12,2) CHECK (cash_offer IS NULL OR cash_offer >= 0),
  credit_offer numeric(12,2) CHECK (credit_offer IS NULL OR credit_offer >= 0),
  manual_offer_override boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  scan_item_id uuid REFERENCES public.scan_items(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_buylist_items_org_session
  ON public.buylist_items (org_id, session_id);

-- 2.15 Shared Card Catalog Cache
CREATE TABLE IF NOT EXISTS public.card_catalog_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL DEFAULT 'tcgcsv',
  tcgplayer_product_id integer NOT NULL,
  category_id integer NOT NULL,
  group_id integer NOT NULL,
  game text NOT NULL,
  card_name text NOT NULL,
  set_name text NOT NULL,
  set_code text,
  collector_number text,
  rarity text,
  release_year integer,
  finish text NOT NULL DEFAULT 'unknown' CHECK (finish IN ('normal', 'holo', 'reverse_holo', 'etched', 'unknown')),
  allowed_finishes text[] NOT NULL DEFAULT '{}',
  image_url text,
  market_price_usd numeric(10, 2),
  low_price_usd numeric(10, 2),
  mid_price_usd numeric(10, 2),
  high_price_usd numeric(10, 2),
  direct_low_price_usd numeric(10, 2),
  metadata_updated_at timestamptz NOT NULL DEFAULT now(),
  price_updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_card_catalog_cache_source_product_finish
  ON public.card_catalog_cache (source, tcgplayer_product_id, finish);
CREATE INDEX IF NOT EXISTS idx_card_catalog_cache_lookup
  ON public.card_catalog_cache (game, set_code, collector_number, finish);

-- ----------------------------------------------------------------------------
-- 3. Non-destructive compatibility: relax NOT NULL on any legacy extra columns
--    not written by DeckLedger (keeps every existing column and row intact)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_col record;
  v_expected jsonb := '{
    "organizations": ["id","name","slug","plan_tier","billing_status","currency","base_currency","fx_buffer_pct","fx_rates_json","fx_updated_at","created_by","created_at","updated_at"],
    "org_members": ["id","org_id","user_id","role","created_at","updated_at"],
    "storage_locations": ["id","org_id","name","prefix","zone","max_capacity","last_sequence_num","next_prefix","is_active","created_at","updated_at"],
    "inventory_items": ["id","org_id","sku","category","title","set_name","card_number","condition","finish","grading_company","grade_value","quantity","is_bulk","cost_basis","purchase_cost","market_price","market_price_usd","source_currency","list_price","location_id","location_slot","image_url","status","notes","manual_price_override","created_at","updated_at"],
    "marketplace_connections": ["id","org_id","platform","account_label","external_store_id","status","mode","encrypted_access_token","encrypted_refresh_token","encrypted_webhook_secret","token_expires_at","key_version","last_synced_at","created_at","updated_at"],
    "marketplace_listings": ["id","org_id","inventory_item_id","connection_id","platform","external_listing_id","status","listed_price","listed_quantity","estimated_fees","estimated_earnings","currency","manual_price_override","template_id","rendered_title","rendered_description","rendered_payload","last_error","last_synced_at","created_at","updated_at"],
    "orders": ["id","org_id","platform","external_order_id","buyer_name","status","subtotal","shipping_amount","fee_amount","total_amount","ordered_at","created_at","updated_at"],
    "order_items": ["id","org_id","order_id","inventory_item_id","sku","title","quantity","unit_price","created_at"],
    "activity_log": ["id","org_id","actor_user_id","actor_label","action","entity_type","entity_id","summary","metadata","created_at"],
    "platform_fee_configs": ["id","org_id","platform","percent_fee","fixed_fee","currency","created_at","updated_at"],
    "repricing_rules": ["id","org_id","name","platform","category","strategy","adjustment_value","min_margin_percent","floor_price","ceiling_price","rounding_mode","auto_apply","is_active","created_at","updated_at"],
    "repricing_proposals": ["id","org_id","rule_id","listing_id","inventory_item_id","platform","current_price","proposed_price","estimated_fees","estimated_earnings","status","reason","created_at","updated_at"],
    "sift_rule_sets": ["id","org_id","name","description","is_default","created_at","updated_at"],
    "sift_bins": ["id","org_id","rule_set_id","name","bin_code","sorter_bin_code","destination_location_id","is_system_locked","sort_order","created_at","updated_at"],
    "sift_rules": ["id","org_id","rule_set_id","target_bin_id","priority","category","min_market_price","max_market_price","condition_in","is_foil","action","is_active","created_at","updated_at"],
    "scan_sessions": ["id","org_id","created_by","name","mode","rule_set_id","mobile_token_hash","mobile_token_expires_at","is_active","total_scanned","created_at","updated_at"],
    "scan_items": ["id","org_id","session_id","inventory_item_id","assigned_bin_id","category","title","set_name","card_number","condition","confidence","estimated_price","status","raw_ai_payload","image_url","created_at","updated_at"],
    "listing_templates": ["id","org_id","platform","name","is_default","title_template","description_template","tags_template","category_config","condition_mapping","shipping_config","platform_attributes","payload_template","max_title_length","created_at","updated_at"],
    "marketplace_sync_queue": ["id","org_id","connection_id","listing_id","platform","operation","payload","status","attempts","max_attempts","next_attempt_at","last_error","created_at","updated_at"]
  }'::jsonb;
BEGIN
  FOR v_col IN
    SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND v_expected ? c.table_name
      AND c.is_nullable = 'NO'
      AND c.column_default IS NULL
      AND NOT ((v_expected -> c.table_name) ? c.column_name)
      AND NOT EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE i.indrelid = format('public.%I', c.table_name)::regclass
          AND i.indisprimary
          AND a.attname = c.column_name
      )
  LOOP
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN %I DROP NOT NULL', v_col.table_name, v_col.column_name);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Safe projection view for marketplace connections (hides encrypted tokens)
-- ----------------------------------------------------------------------------
DROP VIEW IF EXISTS public.marketplace_connections_safe;
CREATE VIEW public.marketplace_connections_safe
WITH (security_invoker = true) AS
SELECT
  id,
  org_id,
  platform,
  account_label,
  external_store_id,
  status,
  mode,
  token_expires_at,
  last_synced_at,
  created_at,
  updated_at
FROM public.marketplace_connections;

-- ----------------------------------------------------------------------------
-- 5. Security helper functions & RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_org_member(target_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.org_members m
    WHERE m.org_id = target_org_id
      AND m.user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_org_admin(target_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.org_members m
    WHERE m.org_id = target_org_id
      AND m.user_id = auth.uid()
      AND m.role IN ('owner', 'admin')
  );
$$;

DROP FUNCTION IF EXISTS public.create_organization_for_current_user(text, text, text);
CREATE OR REPLACE FUNCTION public.create_organization_for_current_user(
  p_name text,
  p_slug text,
  p_plan_tier text DEFAULT 'starter'
)
RETURNS public.organizations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_org public.organizations;
  v_slug text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_plan_tier NOT IN ('starter', 'pro', 'business') THEN
    RAISE EXCEPTION 'Invalid paid plan tier: %', p_plan_tier;
  END IF;

  v_slug := lower(trim(COALESCE(NULLIF(p_slug, ''), 'shop')));
  IF EXISTS (SELECT 1 FROM public.organizations WHERE slug = v_slug) THEN
    v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  END IF;

  INSERT INTO public.organizations (name, slug, plan_tier, created_by)
  VALUES (trim(p_name), v_slug, p_plan_tier, v_user_id)
  RETURNING * INTO v_org;

  INSERT INTO public.org_members (org_id, user_id, role)
  VALUES (v_org.id, v_user_id, 'owner')
  ON CONFLICT (org_id, user_id) DO NOTHING;

  INSERT INTO public.activity_log (org_id, actor_user_id, actor_label, action, entity_type, entity_id, summary)
  VALUES (v_org.id, v_user_id, 'Owner', 'org.created', 'organization', v_org.id::text, 'Created organization ' || v_org.name);

  RETURN v_org;
END;
$$;

DROP FUNCTION IF EXISTS public.next_prefix_label(text);
CREATE OR REPLACE FUNCTION public.next_prefix_label(p_prefix text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_len integer;
  v_last_char text;
  v_ascii integer;
BEGIN
  IF p_prefix IS NULL OR length(trim(p_prefix)) = 0 THEN
    RETURN 'B';
  END IF;
  v_len := length(p_prefix);
  v_last_char := right(p_prefix, 1);
  v_ascii := ascii(v_last_char);
  IF v_ascii >= 65 AND v_ascii < 90 THEN
    RETURN left(p_prefix, v_len - 1) || chr(v_ascii + 1);
  ELSIF v_ascii = 90 THEN
    RETURN left(p_prefix, v_len - 1) || 'AA';
  END IF;
  RETURN p_prefix || '-NEXT';
END;
$$;

DROP FUNCTION IF EXISTS public.allocate_location_slot(uuid, uuid);
CREATE OR REPLACE FUNCTION public.allocate_location_slot(
  p_org_id uuid,
  p_location_id uuid
)
RETURNS TABLE (location_id uuid, slot_code text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loc public.storage_locations;
  v_next_loc public.storage_locations;
  v_next_seq integer;
  v_rollover_prefix text;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_org_member(p_org_id) THEN
    RAISE EXCEPTION 'Access denied for organization';
  END IF;

  SELECT * INTO v_loc
  FROM public.storage_locations
  WHERE id = p_location_id AND org_id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Storage location not found';
  END IF;

  IF v_loc.last_sequence_num < v_loc.max_capacity THEN
    v_next_seq := v_loc.last_sequence_num + 1;
    UPDATE public.storage_locations
    SET last_sequence_num = v_next_seq
    WHERE id = v_loc.id;

    RETURN QUERY SELECT v_loc.id, v_loc.prefix || '-' || lpad(v_next_seq::text, 3, '0');
    RETURN;
  END IF;

  v_rollover_prefix := COALESCE(NULLIF(trim(v_loc.next_prefix), ''), public.next_prefix_label(v_loc.prefix));

  SELECT * INTO v_next_loc
  FROM public.storage_locations
  WHERE org_id = p_org_id AND prefix = v_rollover_prefix
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.storage_locations (org_id, name, prefix, zone, max_capacity, last_sequence_num)
    VALUES (p_org_id, 'Box ' || v_rollover_prefix, v_rollover_prefix, v_loc.zone, v_loc.max_capacity, 0)
    RETURNING * INTO v_next_loc;
  END IF;

  RETURN QUERY SELECT * FROM public.allocate_location_slot(p_org_id, v_next_loc.id);
END;
$$;

DROP FUNCTION IF EXISTS public.process_marketplace_order(uuid, text, text, text, numeric, numeric, numeric, numeric, jsonb);
CREATE OR REPLACE FUNCTION public.process_marketplace_order(
  p_org_id uuid,
  p_platform text,
  p_external_order_id text,
  p_buyer_name text,
  p_subtotal numeric,
  p_shipping_amount numeric,
  p_fee_amount numeric,
  p_total_amount numeric,
  p_items jsonb
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.orders;
  v_order public.orders;
  v_item jsonb;
  v_inv public.inventory_items;
  v_qty integer;
  v_item_id uuid;
  v_new_qty integer;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_org_member(p_org_id) THEN
    RAISE EXCEPTION 'Access denied for organization';
  END IF;

  SELECT * INTO v_existing
  FROM public.orders
  WHERE org_id = p_org_id
    AND platform = p_platform
    AND external_order_id = p_external_order_id;

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  INSERT INTO public.orders (
    org_id, platform, external_order_id, buyer_name, status,
    subtotal, shipping_amount, fee_amount, total_amount
  )
  VALUES (
    p_org_id, p_platform, p_external_order_id, COALESCE(p_buyer_name, ''), 'paid',
    COALESCE(p_subtotal, 0), COALESCE(p_shipping_amount, 0), COALESCE(p_fee_amount, 0), COALESCE(p_total_amount, 0)
  )
  RETURNING * INTO v_order;

  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) AS value
    ORDER BY (value->>'inventory_item_id') ASC
  LOOP
    v_item_id := (v_item->>'inventory_item_id')::uuid;
    v_qty := GREATEST(1, COALESCE((v_item->>'quantity')::integer, 1));

    SELECT * INTO v_inv
    FROM public.inventory_items
    WHERE id = v_item_id AND org_id = p_org_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Inventory item % not found for organization', v_item_id;
    END IF;

    IF v_inv.quantity < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock for SKU % (available %, requested %)', v_inv.sku, v_inv.quantity, v_qty;
    END IF;

    v_new_qty := v_inv.quantity - v_qty;

    UPDATE public.inventory_items
    SET quantity = v_new_qty,
        status = CASE WHEN v_new_qty = 0 THEN 'sold_out' ELSE status END
    WHERE id = v_inv.id;

    UPDATE public.marketplace_listings
    SET listed_quantity = LEAST(listed_quantity, v_new_qty),
        status = CASE WHEN v_new_qty = 0 THEN 'sold_out' ELSE status END
    WHERE org_id = p_org_id
      AND inventory_item_id = v_inv.id;

    INSERT INTO public.order_items (
      org_id, order_id, inventory_item_id, sku, title, quantity, unit_price
    )
    VALUES (
      p_org_id, v_order.id, v_inv.id, v_inv.sku, v_inv.title, v_qty,
      COALESCE((v_item->>'unit_price')::numeric, v_inv.list_price)
    );
  END LOOP;

  INSERT INTO public.activity_log (
    org_id, actor_label, action, entity_type, entity_id, summary, metadata
  )
  VALUES (
    p_org_id,
    initcap(p_platform) || ' Sync',
    'order.processed',
    'order',
    v_order.id::text,
    'Processed ' || p_platform || ' order #' || p_external_order_id,
    jsonb_build_object('platform', p_platform, 'external_order_id', p_external_order_id, 'total_amount', p_total_amount)
  );

  RETURN v_order;
END;
$$;

DROP FUNCTION IF EXISTS public.calculate_platform_fee_and_earnings(uuid, text, numeric);
CREATE OR REPLACE FUNCTION public.calculate_platform_fee_and_earnings(
  p_org_id uuid,
  p_platform text,
  p_price numeric
)
RETURNS TABLE (estimated_fees numeric, estimated_earnings numeric)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_percent numeric(6,4);
  v_fixed numeric(10,2);
  v_fees numeric(12,2);
  v_earnings numeric(12,2);
BEGIN
  SELECT percent_fee, fixed_fee INTO v_percent, v_fixed
  FROM public.platform_fee_configs
  WHERE org_id = p_org_id AND platform = p_platform;

  IF NOT FOUND THEN
    IF p_platform = 'ebay' THEN
      v_percent := 13.2500;
      v_fixed := 0.40;
    ELSE
      v_percent := 2.9000;
      v_fixed := 0.30;
    END IF;
  END IF;

  IF COALESCE(p_price, 0) <= 0 THEN
    RETURN QUERY SELECT 0.00::numeric, 0.00::numeric;
    RETURN;
  END IF;

  v_fees := round((p_price * (v_percent / 100.0)) + v_fixed, 2);
  v_earnings := round(GREATEST(0, p_price - v_fees), 2);
  RETURN QUERY SELECT v_fees, v_earnings;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_sync_listing_fee_estimates()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_calc record;
BEGIN
  SELECT * INTO v_calc
  FROM public.calculate_platform_fee_and_earnings(NEW.org_id, NEW.platform, NEW.listed_price);
  NEW.estimated_fees := v_calc.estimated_fees;
  NEW.estimated_earnings := v_calc.estimated_earnings;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_sync_proposal_fee_estimates()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_calc record;
BEGIN
  SELECT * INTO v_calc
  FROM public.calculate_platform_fee_and_earnings(NEW.org_id, NEW.platform, NEW.proposed_price);
  NEW.estimated_fees := v_calc.estimated_fees;
  NEW.estimated_earnings := v_calc.estimated_earnings;
  RETURN NEW;
END;
$$;

DROP FUNCTION IF EXISTS public.seed_default_platform_fee_configs(uuid);
CREATE OR REPLACE FUNCTION public.seed_default_platform_fee_configs(p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_org_member(p_org_id) THEN
    RAISE EXCEPTION 'Access denied for organization';
  END IF;

  INSERT INTO public.platform_fee_configs (org_id, platform, percent_fee, fixed_fee)
  VALUES
    (p_org_id, 'ebay', 13.2500, 0.40),
    (p_org_id, 'shopify', 2.9000, 0.30),
    (p_org_id, 'wix', 2.9000, 0.30),
    (p_org_id, 'square', 2.9000, 0.30),
    (p_org_id, 'mana_pool', 8.5000, 0.30),
    (p_org_id, 'woocommerce', 2.9000, 0.30),
    (p_org_id, 'tcgplayer', 10.2500, 0.30),
    (p_org_id, 'cardmarket', 5.0000, 0.00)
  ON CONFLICT (org_id, platform) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_locked_sift_bin()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.is_system_locked THEN
    RAISE EXCEPTION 'Cannot delete locked system sift bin: %', OLD.name;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.is_system_locked AND (NEW.is_system_locked = false OR NEW.name <> OLD.name) THEN
    RAISE EXCEPTION 'Cannot unlock or rename locked system sift bin: %', OLD.name;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Triggers
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_organizations_updated_at ON public.organizations;
CREATE TRIGGER trg_organizations_updated_at BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_org_members_updated_at ON public.org_members;
CREATE TRIGGER trg_org_members_updated_at BEFORE UPDATE ON public.org_members FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_storage_locations_updated_at ON public.storage_locations;
CREATE TRIGGER trg_storage_locations_updated_at BEFORE UPDATE ON public.storage_locations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_inventory_items_updated_at ON public.inventory_items;
CREATE TRIGGER trg_inventory_items_updated_at BEFORE UPDATE ON public.inventory_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_marketplace_connections_updated_at ON public.marketplace_connections;
CREATE TRIGGER trg_marketplace_connections_updated_at BEFORE UPDATE ON public.marketplace_connections FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_marketplace_listings_updated_at ON public.marketplace_listings;
CREATE TRIGGER trg_marketplace_listings_updated_at BEFORE UPDATE ON public.marketplace_listings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_orders_updated_at ON public.orders;
CREATE TRIGGER trg_orders_updated_at BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_platform_fee_configs_updated_at ON public.platform_fee_configs;
CREATE TRIGGER trg_platform_fee_configs_updated_at BEFORE UPDATE ON public.platform_fee_configs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_repricing_rules_updated_at ON public.repricing_rules;
CREATE TRIGGER trg_repricing_rules_updated_at BEFORE UPDATE ON public.repricing_rules FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_repricing_proposals_updated_at ON public.repricing_proposals;
CREATE TRIGGER trg_repricing_proposals_updated_at BEFORE UPDATE ON public.repricing_proposals FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_sift_rule_sets_updated_at ON public.sift_rule_sets;
CREATE TRIGGER trg_sift_rule_sets_updated_at BEFORE UPDATE ON public.sift_rule_sets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_sift_bins_updated_at ON public.sift_bins;
CREATE TRIGGER trg_sift_bins_updated_at BEFORE UPDATE ON public.sift_bins FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_sift_rules_updated_at ON public.sift_rules;
CREATE TRIGGER trg_sift_rules_updated_at BEFORE UPDATE ON public.sift_rules FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_scan_sessions_updated_at ON public.scan_sessions;
CREATE TRIGGER trg_scan_sessions_updated_at BEFORE UPDATE ON public.scan_sessions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_scan_items_updated_at ON public.scan_items;
CREATE TRIGGER trg_scan_items_updated_at BEFORE UPDATE ON public.scan_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_listing_templates_updated_at ON public.listing_templates;
CREATE TRIGGER trg_listing_templates_updated_at BEFORE UPDATE ON public.listing_templates FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_marketplace_sync_queue_updated_at ON public.marketplace_sync_queue;
CREATE TRIGGER trg_marketplace_sync_queue_updated_at BEFORE UPDATE ON public.marketplace_sync_queue FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_buylist_payout_rules_updated_at ON public.buylist_payout_rules;
CREATE TRIGGER trg_buylist_payout_rules_updated_at BEFORE UPDATE ON public.buylist_payout_rules FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_buylist_sessions_updated_at ON public.buylist_sessions;
CREATE TRIGGER trg_buylist_sessions_updated_at BEFORE UPDATE ON public.buylist_sessions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_buylist_items_updated_at ON public.buylist_items;
CREATE TRIGGER trg_buylist_items_updated_at BEFORE UPDATE ON public.buylist_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_marketplace_listings_fees ON public.marketplace_listings;
CREATE TRIGGER trg_marketplace_listings_fees
  BEFORE INSERT OR UPDATE OF listed_price, platform
  ON public.marketplace_listings
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_listing_fee_estimates();

DROP TRIGGER IF EXISTS trg_repricing_proposals_fees ON public.repricing_proposals;
CREATE TRIGGER trg_repricing_proposals_fees
  BEFORE INSERT OR UPDATE OF proposed_price, platform
  ON public.repricing_proposals
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_proposal_fee_estimates();

DROP TRIGGER IF EXISTS trg_protect_locked_sift_bin ON public.sift_bins;
CREATE TRIGGER trg_protect_locked_sift_bin
  BEFORE UPDATE OR DELETE ON public.sift_bins
  FOR EACH ROW EXECUTE FUNCTION public.protect_locked_sift_bin();

-- ----------------------------------------------------------------------------
-- 7. Strict Multi-Tenant Row Level Security (org_id isolation) & Grants
-- ----------------------------------------------------------------------------
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_fee_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repricing_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repricing_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sift_rule_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sift_bins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sift_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scan_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scan_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_sync_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sorter_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buylist_payout_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buylist_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buylist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_catalog_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS organizations_select ON public.organizations;
CREATE POLICY organizations_select ON public.organizations FOR SELECT USING (public.is_org_member(id));
DROP POLICY IF EXISTS organizations_update ON public.organizations;
CREATE POLICY organizations_update ON public.organizations FOR UPDATE USING (public.is_org_admin(id)) WITH CHECK (public.is_org_admin(id));

DROP POLICY IF EXISTS org_members_select ON public.org_members;
CREATE POLICY org_members_select ON public.org_members FOR SELECT USING (public.is_org_member(org_id));
DROP POLICY IF EXISTS org_members_manage ON public.org_members;
CREATE POLICY org_members_manage ON public.org_members FOR ALL USING (public.is_org_admin(org_id)) WITH CHECK (public.is_org_admin(org_id));

DROP POLICY IF EXISTS storage_locations_tenant ON public.storage_locations;
CREATE POLICY storage_locations_tenant ON public.storage_locations FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS inventory_items_tenant ON public.inventory_items;
CREATE POLICY inventory_items_tenant ON public.inventory_items FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS marketplace_connections_tenant ON public.marketplace_connections;
CREATE POLICY marketplace_connections_tenant ON public.marketplace_connections FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS marketplace_listings_tenant ON public.marketplace_listings;
CREATE POLICY marketplace_listings_tenant ON public.marketplace_listings FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS orders_tenant ON public.orders;
CREATE POLICY orders_tenant ON public.orders FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS order_items_tenant ON public.order_items;
CREATE POLICY order_items_tenant ON public.order_items FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS activity_log_tenant ON public.activity_log;
CREATE POLICY activity_log_tenant ON public.activity_log FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS platform_fee_configs_tenant ON public.platform_fee_configs;
CREATE POLICY platform_fee_configs_tenant ON public.platform_fee_configs FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS repricing_rules_tenant ON public.repricing_rules;
CREATE POLICY repricing_rules_tenant ON public.repricing_rules FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS repricing_proposals_tenant ON public.repricing_proposals;
CREATE POLICY repricing_proposals_tenant ON public.repricing_proposals FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS sift_rule_sets_tenant ON public.sift_rule_sets;
CREATE POLICY sift_rule_sets_tenant ON public.sift_rule_sets FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS sift_bins_tenant ON public.sift_bins;
CREATE POLICY sift_bins_tenant ON public.sift_bins FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS sift_rules_tenant ON public.sift_rules;
CREATE POLICY sift_rules_tenant ON public.sift_rules FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS scan_sessions_tenant ON public.scan_sessions;
CREATE POLICY scan_sessions_tenant ON public.scan_sessions FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS scan_items_tenant ON public.scan_items;
CREATE POLICY scan_items_tenant ON public.scan_items FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS listing_templates_tenant ON public.listing_templates;
CREATE POLICY listing_templates_tenant ON public.listing_templates FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS marketplace_webhook_events_tenant ON public.marketplace_webhook_events;
CREATE POLICY marketplace_webhook_events_tenant ON public.marketplace_webhook_events FOR SELECT USING (org_id IS NOT NULL AND public.is_org_member(org_id));

DROP POLICY IF EXISTS marketplace_sync_queue_tenant ON public.marketplace_sync_queue;
CREATE POLICY marketplace_sync_queue_tenant ON public.marketplace_sync_queue FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS sorter_devices_tenant ON public.sorter_devices;
CREATE POLICY sorter_devices_tenant ON public.sorter_devices FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS buylist_payout_rules_tenant ON public.buylist_payout_rules;
CREATE POLICY buylist_payout_rules_tenant ON public.buylist_payout_rules FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS buylist_sessions_tenant ON public.buylist_sessions;
CREATE POLICY buylist_sessions_tenant ON public.buylist_sessions FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS buylist_items_tenant ON public.buylist_items;
CREATE POLICY buylist_items_tenant ON public.buylist_items FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS "Authenticated users can read catalog cache" ON public.card_catalog_cache;
CREATE POLICY "Authenticated users can read catalog cache" ON public.card_catalog_cache FOR SELECT TO authenticated USING (true);

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;

REVOKE SELECT ON public.marketplace_connections FROM anon, authenticated;
GRANT SELECT (
  id, org_id, platform, account_label, external_store_id,
  status, mode, token_expires_at, last_synced_at, created_at, updated_at
) ON public.marketplace_connections TO authenticated;
GRANT SELECT ON public.marketplace_connections_safe TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON public.card_catalog_cache FROM anon, authenticated;
GRANT SELECT ON public.card_catalog_cache TO authenticated;

GRANT EXECUTE ON FUNCTION public.is_org_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_org_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_organization_for_current_user(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.allocate_location_slot(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.process_marketplace_order(uuid, text, text, text, numeric, numeric, numeric, numeric, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_platform_fee_and_earnings(uuid, text, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.seed_default_platform_fee_configs(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Private Card Photo Storage Bucket (`card-photos`) & Realtime Streams
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'card-photos',
  'card-photos',
  false,
  10485760,
  ARRAY['image/webp', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Org members can view their shop card photos" ON storage.objects;
CREATE POLICY "Org members can view their shop card photos"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Org members can upload their shop card photos" ON storage.objects;
CREATE POLICY "Org members can upload their shop card photos"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Org members can update their shop card photos" ON storage.objects;
CREATE POLICY "Org members can update their shop card photos"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Org members can delete their shop card photos" ON storage.objects;
CREATE POLICY "Org members can delete their shop card photos"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'scan_items'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.scan_items;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'inventory_items'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_items;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'orders'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
    END IF;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 9. Immediately reload PostgREST API schema cache
-- ----------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- Migration: 0001_init.sql
-- ============================================================================
-- 0001_init.sql: Core multi-tenant schema, RLS, storage slot allocation, and atomic order processing
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  plan_tier text NOT NULL DEFAULT 'starter' CHECK (plan_tier IN ('starter', 'pro', 'business')),
  billing_status text NOT NULL DEFAULT 'active' CHECK (billing_status IN ('active', 'past_due', 'canceled', 'trialing')),
  currency text NOT NULL DEFAULT 'USD',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.org_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);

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

CREATE TABLE IF NOT EXISTS public.storage_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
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

CREATE TABLE IF NOT EXISTS public.inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  sku text NOT NULL,
  category text NOT NULL,
  title text NOT NULL,
  set_name text NOT NULL DEFAULT '',
  card_number text NOT NULL DEFAULT '',
  condition text NOT NULL DEFAULT 'NM',
  finish text NOT NULL DEFAULT 'Regular',
  grading_company text,
  grade_value text,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  is_bulk boolean NOT NULL DEFAULT false,
  cost_basis numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (cost_basis >= 0),
  market_price numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (market_price >= 0),
  list_price numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (list_price >= 0),
  location_id uuid REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  location_slot text,
  image_url text,
  status text NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock', 'listed', 'reserved', 'sold_out', 'archived')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, sku)
);

CREATE TABLE IF NOT EXISTS public.marketplace_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  account_label text NOT NULL,
  external_store_id text,
  status text NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected', 'error', 'syncing')),
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, platform)
);

CREATE TABLE IF NOT EXISTS public.marketplace_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  connection_id uuid REFERENCES public.marketplace_connections(id) ON DELETE SET NULL,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  external_listing_id text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'ended', 'error', 'sold_out')),
  listed_price numeric(12,2) NOT NULL DEFAULT 0.00 CHECK (listed_price >= 0),
  listed_quantity integer NOT NULL DEFAULT 0 CHECK (listed_quantity >= 0),
  estimated_fees numeric(12,2) NOT NULL DEFAULT 0.00,
  estimated_earnings numeric(12,2) NOT NULL DEFAULT 0.00,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, inventory_item_id, platform)
);

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'manual')),
  external_order_id text NOT NULL,
  buyer_name text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'packed', 'shipped', 'canceled', 'refunded')),
  subtotal numeric(12,2) NOT NULL DEFAULT 0.00,
  shipping_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  fee_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  total_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  ordered_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, platform, external_order_id)
);

CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  sku text NOT NULL,
  title text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL DEFAULT 0.00,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.activity_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_label text NOT NULL DEFAULT 'System',
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  summary text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_org_members_user_id ON public.org_members (user_id);
CREATE INDEX IF NOT EXISTS idx_inventory_items_org_category ON public.inventory_items (org_id, category);
CREATE INDEX IF NOT EXISTS idx_inventory_items_org_status ON public.inventory_items (org_id, status);
CREATE INDEX IF NOT EXISTS idx_marketplace_listings_org_platform ON public.marketplace_listings (org_id, platform);
CREATE INDEX IF NOT EXISTS idx_orders_org_ordered_at ON public.orders (org_id, ordered_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_log_org_created_at ON public.activity_log (org_id, created_at DESC);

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

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_log ENABLE ROW LEVEL SECURITY;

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
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_plan_tier NOT IN ('starter', 'pro', 'business') THEN
    RAISE EXCEPTION 'Invalid paid plan tier: %', p_plan_tier;
  END IF;

  INSERT INTO public.organizations (name, slug, plan_tier, created_by)
  VALUES (trim(p_name), lower(trim(p_slug)), p_plan_tier, v_user_id)
  RETURNING * INTO v_org;

  INSERT INTO public.org_members (org_id, user_id, role)
  VALUES (v_org.id, v_user_id, 'owner')
  ON CONFLICT (org_id, user_id) DO NOTHING;

  INSERT INTO public.activity_log (org_id, actor_user_id, actor_label, action, entity_type, entity_id, summary)
  VALUES (v_org.id, v_user_id, 'Owner', 'org.created', 'organization', v_org.id::text, 'Created organization ' || v_org.name);

  RETURN v_org;
END;
$$;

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


-- ============================================================================
-- Migration: 0002_repricing_fees.sql
-- ============================================================================
-- 0002_repricing_fees.sql: Platform fee configurations, repricing rules, proposals, and fee triggers
CREATE TABLE IF NOT EXISTS public.platform_fee_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  percent_fee numeric(6,4) NOT NULL CHECK (percent_fee >= 0),
  fixed_fee numeric(10,2) NOT NULL CHECK (fixed_fee >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, platform)
);

CREATE TABLE IF NOT EXISTS public.repricing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  platform text CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  category text,
  strategy text NOT NULL DEFAULT 'pct_below',
  adjustment_value numeric(10,2) NOT NULL DEFAULT 0.00,
  min_margin_percent numeric(6,2) NOT NULL DEFAULT 10.00,
  floor_price numeric(12,2) NOT NULL DEFAULT 0.99 CHECK (floor_price >= 0),
  ceiling_price numeric(12,2),
  rounding_mode text NOT NULL DEFAULT 'charm' CHECK (rounding_mode IN ('charm', 'quarter', 'exact')),
  auto_apply boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.repricing_rules
  ADD COLUMN IF NOT EXISTS ceiling_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS rounding_mode text NOT NULL DEFAULT 'charm';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'repricing_rules_strategy_check'
  ) THEN
    ALTER TABLE public.repricing_rules DROP CONSTRAINT repricing_rules_strategy_check;
  END IF;
  ALTER TABLE public.repricing_rules
    ADD CONSTRAINT repricing_rules_strategy_check
    CHECK (strategy IN ('match_market', 'undercut_percent', 'markup_percent', 'margin_floor', 'pct_above', 'pct_below', 'flat_above', 'flat_below', 'fee_offset'));
END $$;

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS manual_price_override boolean NOT NULL DEFAULT false;

ALTER TABLE public.marketplace_listings
  ADD COLUMN IF NOT EXISTS manual_price_override boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.repricing_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  rule_id uuid REFERENCES public.repricing_rules(id) ON DELETE SET NULL,
  listing_id uuid NOT NULL REFERENCES public.marketplace_listings(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  current_price numeric(12,2) NOT NULL CHECK (current_price >= 0),
  proposed_price numeric(12,2) NOT NULL CHECK (proposed_price >= 0),
  estimated_fees numeric(12,2) NOT NULL DEFAULT 0.00,
  estimated_earnings numeric(12,2) NOT NULL DEFAULT 0.00,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'applied')),
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_platform_fee_configs_updated_at ON public.platform_fee_configs;
CREATE TRIGGER trg_platform_fee_configs_updated_at BEFORE UPDATE ON public.platform_fee_configs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_repricing_rules_updated_at ON public.repricing_rules;
CREATE TRIGGER trg_repricing_rules_updated_at BEFORE UPDATE ON public.repricing_rules FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_repricing_proposals_updated_at ON public.repricing_proposals;
CREATE TRIGGER trg_repricing_proposals_updated_at BEFORE UPDATE ON public.repricing_proposals FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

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

DROP TRIGGER IF EXISTS trg_marketplace_listings_fees ON public.marketplace_listings;
CREATE TRIGGER trg_marketplace_listings_fees
  BEFORE INSERT OR UPDATE OF listed_price, platform
  ON public.marketplace_listings
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_listing_fee_estimates();

DROP TRIGGER IF EXISTS trg_repricing_proposals_fees ON public.repricing_proposals;
CREATE TRIGGER trg_repricing_proposals_fees
  BEFORE INSERT OR UPDATE OF proposed_price, platform
  ON public.repricing_proposals
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_proposal_fee_estimates();

CREATE OR REPLACE FUNCTION public.seed_default_platform_fee_configs(p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.platform_fee_configs (org_id, platform, percent_fee, fixed_fee)
  VALUES
    (p_org_id, 'ebay', 13.2500, 0.40),
    (p_org_id, 'shopify', 2.9000, 0.30),
    (p_org_id, 'wix', 2.9000, 0.30),
    (p_org_id, 'square', 2.9000, 0.30)
  ON CONFLICT (org_id, platform) DO NOTHING;
END;
$$;

ALTER TABLE public.platform_fee_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repricing_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repricing_proposals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_fee_configs_tenant ON public.platform_fee_configs;
CREATE POLICY platform_fee_configs_tenant ON public.platform_fee_configs FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS repricing_rules_tenant ON public.repricing_rules;
CREATE POLICY repricing_rules_tenant ON public.repricing_rules FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS repricing_proposals_tenant ON public.repricing_proposals;
CREATE POLICY repricing_proposals_tenant ON public.repricing_proposals FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));


-- ============================================================================
-- Migration: 0003_scan_sift_bins.sql
-- ============================================================================
-- 0003_scan_sift_bins.sql: Automated sifting rule sets, locked Manual Review bin, scan sessions, and scan items
CREATE TABLE IF NOT EXISTS public.sift_rule_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sift_bins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  rule_set_id uuid REFERENCES public.sift_rule_sets(id) ON DELETE CASCADE,
  name text NOT NULL,
  bin_code text NOT NULL,
  destination_location_id uuid REFERENCES public.storage_locations(id) ON DELETE SET NULL,
  is_system_locked boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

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

DROP TRIGGER IF EXISTS trg_protect_locked_sift_bin ON public.sift_bins;
CREATE TRIGGER trg_protect_locked_sift_bin
  BEFORE UPDATE OR DELETE ON public.sift_bins
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_locked_sift_bin();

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
  action text NOT NULL DEFAULT 'route_to_bin' CHECK (action IN ('route_to_bin', 'list_immediately', 'bulk_box', 'manual_review')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scan_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name text NOT NULL,
  mode text NOT NULL DEFAULT 'scan' CHECK (mode IN ('scan', 'scan_and_sift')),
  rule_set_id uuid REFERENCES public.sift_rule_sets(id) ON DELETE SET NULL,
  mobile_token_hash text,
  mobile_token_expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  total_scanned integer NOT NULL DEFAULT 0 CHECK (total_scanned >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scan_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.scan_sessions(id) ON DELETE CASCADE,
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  assigned_bin_id uuid REFERENCES public.sift_bins(id) ON DELETE SET NULL,
  category text NOT NULL,
  title text NOT NULL,
  set_name text NOT NULL DEFAULT '',
  card_number text NOT NULL DEFAULT '',
  condition text NOT NULL DEFAULT 'NM',
  confidence numeric(5,4) NOT NULL DEFAULT 0.0000,
  estimated_price numeric(12,2) NOT NULL DEFAULT 0.00,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'manual_review', 'committed')),
  raw_ai_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  image_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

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

ALTER TABLE public.sift_rule_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sift_bins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sift_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scan_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scan_items ENABLE ROW LEVEL SECURITY;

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


-- ============================================================================
-- Migration: 0004_listing_templates.sql
-- ============================================================================
-- 0004_listing_templates.sql: Platform listing templates and rendered listing payload columns
CREATE TABLE IF NOT EXISTS public.listing_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  name text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  title_template text NOT NULL,
  description_template text NOT NULL,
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
  ADD COLUMN IF NOT EXISTS tags_template text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS condition_mapping jsonb NOT NULL DEFAULT '{"NM":"NM","LP":"LP","MP":"MP","HP":"HP","DMG":"DMG"}'::jsonb,
  ADD COLUMN IF NOT EXISTS shipping_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS platform_attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS payload_template jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS max_title_length integer NOT NULL DEFAULT 100;

CREATE UNIQUE INDEX IF NOT EXISTS idx_listing_templates_one_default_per_platform
  ON public.listing_templates (org_id, platform)
  WHERE is_default = true;

ALTER TABLE public.marketplace_listings
  ADD COLUMN IF NOT EXISTS template_id uuid REFERENCES public.listing_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rendered_title text,
  ADD COLUMN IF NOT EXISTS rendered_description text,
  ADD COLUMN IF NOT EXISTS rendered_payload jsonb;

DROP TRIGGER IF EXISTS trg_listing_templates_updated_at ON public.listing_templates;
CREATE TRIGGER trg_listing_templates_updated_at BEFORE UPDATE ON public.listing_templates FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.listing_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS listing_templates_tenant ON public.listing_templates;
CREATE POLICY listing_templates_tenant ON public.listing_templates FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));


-- ============================================================================
-- Migration: 0005_live_marketplace_wiring.sql
-- ============================================================================
-- 0005_live_marketplace_wiring.sql: Encrypted credentials, safe projection view, webhook dedupe, and sync queue
ALTER TABLE public.marketplace_connections
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'simulated' CHECK (mode IN ('live', 'simulated')),
  ADD COLUMN IF NOT EXISTS encrypted_access_token text,
  ADD COLUMN IF NOT EXISTS encrypted_refresh_token text,
  ADD COLUMN IF NOT EXISTS encrypted_webhook_secret text,
  ADD COLUMN IF NOT EXISTS token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS key_version integer NOT NULL DEFAULT 1;

DROP VIEW IF EXISTS public.marketplace_connections_safe;
CREATE OR REPLACE VIEW public.marketplace_connections_safe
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

REVOKE SELECT ON public.marketplace_connections FROM anon, authenticated;
GRANT SELECT (
  id, org_id, platform, account_label, external_store_id,
  status, mode, token_expires_at, last_synced_at, created_at, updated_at
) ON public.marketplace_connections TO authenticated;
GRANT SELECT ON public.marketplace_connections_safe TO authenticated;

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
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  operation text NOT NULL CHECK (operation IN ('publish_listing', 'update_price', 'sync_quantity', 'end_listing', 'pull_orders')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'succeeded', 'retrying', 'dead_letter')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_marketplace_sync_queue_pending
  ON public.marketplace_sync_queue (status, next_attempt_at)
  WHERE status IN ('queued', 'retrying');

DROP TRIGGER IF EXISTS trg_marketplace_sync_queue_updated_at ON public.marketplace_sync_queue;
CREATE TRIGGER trg_marketplace_sync_queue_updated_at BEFORE UPDATE ON public.marketplace_sync_queue FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.marketplace_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_sync_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketplace_webhook_events_tenant ON public.marketplace_webhook_events;
CREATE POLICY marketplace_webhook_events_tenant ON public.marketplace_webhook_events FOR SELECT USING (org_id IS NOT NULL AND public.is_org_member(org_id));

DROP POLICY IF EXISTS marketplace_sync_queue_tenant ON public.marketplace_sync_queue;
CREATE POLICY marketplace_sync_queue_tenant ON public.marketplace_sync_queue FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));


-- ============================================================================
-- Migration: 0006_multi_currency.sql
-- ============================================================================
-- 0006_multi_currency.sql: Multi-Currency & FX Buffer (CAD / USD / EUR) support

-- 1. Organization base currency, FX buffer %, cached/editable reference rates, and last refresh timestamp
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS base_currency text NOT NULL DEFAULT 'CAD'
    CHECK (base_currency IN ('CAD', 'USD', 'EUR')),
  ADD COLUMN IF NOT EXISTS fx_buffer_pct numeric(5,2) NOT NULL DEFAULT 2.00
    CHECK (fx_buffer_pct >= 0 AND fx_buffer_pct <= 50),
  ADD COLUMN IF NOT EXISTS fx_rates_json jsonb NOT NULL DEFAULT '{"USD": 1, "CAD": 1.38, "EUR": 0.92}'::jsonb,
  ADD COLUMN IF NOT EXISTS fx_updated_at timestamptz;

-- Backfill base_currency from legacy currency column where valid
UPDATE public.organizations
SET base_currency = CASE
  WHEN upper(coalesce(currency, '')) IN ('CAD', 'USD', 'EUR') THEN upper(currency)
  ELSE 'CAD'
END
WHERE base_currency IS NULL;

-- 2. Inventory items: preserve original USD reference market value alongside converted market_price
ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS source_currency text NOT NULL DEFAULT 'USD'
    CHECK (source_currency IN ('CAD', 'USD', 'EUR')),
  ADD COLUMN IF NOT EXISTS market_price_usd numeric(10,2)
    CHECK (market_price_usd IS NULL OR market_price_usd >= 0);

UPDATE public.inventory_items
SET market_price_usd = market_price
WHERE market_price_usd IS NULL AND market_price IS NOT NULL AND market_price > 0;

-- 3. Per-channel currency on platform fee configs & marketplace listings
ALTER TABLE public.platform_fee_configs
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD'
    CHECK (currency IN ('CAD', 'USD', 'EUR'));

ALTER TABLE public.marketplace_listings
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD'
    CHECK (currency IN ('CAD', 'USD', 'EUR'));

CREATE INDEX IF NOT EXISTS idx_marketplace_listings_org_currency
  ON public.marketplace_listings(org_id, currency);


-- ============================================================================
-- Migration: 0007_sorter_bridge.sql
-- ============================================================================
-- 0007_sorter_bridge.sql: Physical Card Sorter chute mapping and hardware device authentication

-- 1. Map Scan & Sift bins to deterministic physical sorter chute codes (BIN_1..BIN_8, BIN_MANUAL)
ALTER TABLE public.sift_bins
  ADD COLUMN IF NOT EXISTS sorter_bin_code text;

UPDATE public.sift_bins
SET sorter_bin_code = 'BIN_MANUAL'
WHERE (is_system_locked = true OR name = 'Manual Review')
  AND (sorter_bin_code IS NULL OR trim(sorter_bin_code) = '');

-- 2. Physical sorter devices authenticated via SHA-256 hashed Bearer tokens (strict org_id RLS)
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

CREATE INDEX IF NOT EXISTS idx_sorter_devices_org_active
  ON public.sorter_devices(org_id, is_active);

CREATE INDEX IF NOT EXISTS idx_sorter_devices_token_hash
  ON public.sorter_devices(token_hash);

ALTER TABLE public.sorter_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sorter_devices_tenant ON public.sorter_devices;
CREATE POLICY sorter_devices_tenant ON public.sorter_devices
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));


-- ============================================================================
-- Migration: 20261226060000_buylist_intake.sql
-- ============================================================================
-- 20261226060000_buylist_intake.sql: Buylist & Trade-In payout rules, sessions, line items, and inventory purchase_cost tracking

-- Ensure inventory_items also stores purchase_cost synced with cost_basis for exact buylist COGS reporting
ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS purchase_cost numeric(12,2);

UPDATE public.inventory_items
SET purchase_cost = cost_basis
WHERE purchase_cost IS NULL;

-- 1. Buylist payout rules (strict org_id RLS)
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
  ON public.buylist_payout_rules(org_id, is_active, priority);

ALTER TABLE public.buylist_payout_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS buylist_payout_rules_tenant ON public.buylist_payout_rules;
CREATE POLICY buylist_payout_rules_tenant ON public.buylist_payout_rules
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

DROP TRIGGER IF EXISTS trg_buylist_payout_rules_updated_at ON public.buylist_payout_rules;
CREATE TRIGGER trg_buylist_payout_rules_updated_at
  BEFORE UPDATE ON public.buylist_payout_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. Buylist trade-in sessions (strict org_id RLS)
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
  ON public.buylist_sessions(org_id, status, created_at DESC);

ALTER TABLE public.buylist_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS buylist_sessions_tenant ON public.buylist_sessions;
CREATE POLICY buylist_sessions_tenant ON public.buylist_sessions
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

DROP TRIGGER IF EXISTS trg_buylist_sessions_updated_at ON public.buylist_sessions;
CREATE TRIGGER trg_buylist_sessions_updated_at
  BEFORE UPDATE ON public.buylist_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Buylist line items (strict org_id RLS)
CREATE TABLE IF NOT EXISTS public.buylist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.buylist_sessions(id) ON DELETE CASCADE,
  game text NOT NULL DEFAULT 'PokÃ©mon',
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
  ON public.buylist_items(org_id, session_id);

ALTER TABLE public.buylist_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS buylist_items_tenant ON public.buylist_items;
CREATE POLICY buylist_items_tenant ON public.buylist_items
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

DROP TRIGGER IF EXISTS trg_buylist_items_updated_at ON public.buylist_items;
CREATE TRIGGER trg_buylist_items_updated_at
  BEFORE UPDATE ON public.buylist_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================================
-- Migration: 20261226070000_card_catalog_cache.sql
-- ============================================================================
-- Shared card catalog cache populated daily from TCGCSV public endpoints
-- Readable by authenticated users; writable strictly by server service_role (no client write policies)

create table if not exists public.card_catalog_cache (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'tcgcsv',
  tcgplayer_product_id integer not null,
  category_id integer not null,
  group_id integer not null,
  game text not null,
  card_name text not null,
  set_name text not null,
  set_code text,
  collector_number text,
  rarity text,
  release_year integer,
  finish text not null default 'unknown'
    check (finish in ('normal', 'holo', 'reverse_holo', 'etched', 'unknown')),
  allowed_finishes text[] not null default '{}',
  image_url text,
  market_price_usd numeric(10, 2),
  low_price_usd numeric(10, 2),
  mid_price_usd numeric(10, 2),
  high_price_usd numeric(10, 2),
  direct_low_price_usd numeric(10, 2),
  metadata_updated_at timestamptz not null default now(),
  price_updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Ensure columns exist cleanly when upgrading an earlier card_catalog_cache table
alter table public.card_catalog_cache
  add column if not exists source text not null default 'tcgcsv',
  add column if not exists tcgplayer_product_id integer,
  add column if not exists category_id integer,
  add column if not exists group_id integer,
  add column if not exists release_year integer,
  add column if not exists finish text not null default 'unknown',
  add column if not exists allowed_finishes text[] not null default '{}',
  add column if not exists image_url text,
  add column if not exists market_price_usd numeric(10, 2),
  add column if not exists low_price_usd numeric(10, 2),
  add column if not exists mid_price_usd numeric(10, 2),
  add column if not exists high_price_usd numeric(10, 2),
  add column if not exists direct_low_price_usd numeric(10, 2),
  add column if not exists metadata_updated_at timestamptz not null default now(),
  add column if not exists price_updated_at timestamptz not null default now();

-- Idempotent daily upsert key
create unique index if not exists idx_card_catalog_cache_source_product_finish
  on public.card_catalog_cache (source, tcgplayer_product_id, finish);

-- Fast lookup index for scanner verification and pricing queries
create index if not exists idx_card_catalog_cache_lookup
  on public.card_catalog_cache (game, set_code, collector_number, finish);

alter table public.card_catalog_cache enable row level security;

-- Read-only access for authenticated DeckLedger users; writes require service_role
drop policy if exists "Authenticated users can read catalog cache" on public.card_catalog_cache;
create policy "Authenticated users can read catalog cache"
  on public.card_catalog_cache
  for select
  to authenticated
  using (true);


-- ============================================================================
-- Migration: 20261226090000_storage_realtime_setup.sql
-- ============================================================================
-- 20261226090000_storage_realtime_setup.sql
-- Configures private shop-scoped card photo storage (`card-photos`) and enables
-- Supabase Realtime change streams for scan_items, inventory_items, and orders.

-- 1. Create private `card-photos` Storage bucket (10 MB max, WebP / JPEG / PNG)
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

-- 2. Strict org_id folder isolation on storage.objects (path format: {org_id}/{item_id}.{ext})
DROP POLICY IF EXISTS "Org members can view their shop card photos" ON storage.objects;
CREATE POLICY "Org members can view their shop card photos"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Org members can upload their shop card photos" ON storage.objects;
CREATE POLICY "Org members can upload their shop card photos"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Org members can update their shop card photos" ON storage.objects;
CREATE POLICY "Org members can update their shop card photos"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Org members can delete their shop card photos" ON storage.objects;
CREATE POLICY "Org members can delete their shop card photos"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

-- 3. Enable Realtime streams idempotently for live scan queue, inventory, and orders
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
END
$$;


-- ============================================================================
-- Migration: 20261226100000_scan_session_lifecycle.sql
-- ============================================================================
-- 20261226100000_scan_session_lifecycle.sql: Add explicit open/closed status, closed_at, and close_reason to scan_sessions, plus 'dismissed' status on scan_items

ALTER TABLE public.scan_sessions
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'open';

ALTER TABLE public.scan_sessions
  DROP CONSTRAINT IF EXISTS scan_sessions_status_check;

ALTER TABLE public.scan_sessions
  ADD COLUMN IF NOT EXISTS closed_at timestamptz;

ALTER TABLE public.scan_sessions
  ADD COLUMN IF NOT EXISTS close_reason text
    CHECK (close_reason IN ('completed', 'manual_end'));

-- Backfill existing rows cleanly from is_active
UPDATE public.scan_sessions
SET
  status = CASE WHEN is_active THEN 'open' ELSE 'closed' END,
  closed_at = CASE WHEN is_active THEN NULL ELSE COALESCE(closed_at, updated_at) END,
  close_reason = CASE WHEN is_active THEN NULL ELSE COALESCE(close_reason, 'manual_end') END
WHERE status IS DISTINCT FROM CASE WHEN is_active THEN 'open' ELSE 'closed' END;

ALTER TABLE public.scan_sessions
  ADD CONSTRAINT scan_sessions_status_check
  CHECK (status IN ('open', 'closed'));

CREATE INDEX IF NOT EXISTS idx_scan_sessions_org_status_updated
  ON public.scan_sessions (org_id, status, updated_at DESC);

-- Allow 'dismissed' status on scan_items when a user manually ends a session with unadded cards
ALTER TABLE public.scan_items
  DROP CONSTRAINT IF EXISTS scan_items_status_check;

ALTER TABLE public.scan_items
  ADD CONSTRAINT scan_items_status_check
  CHECK (
    status IN (
      'pending',
      'confirmed',
      'manual_review',
      'committed',
      'dismissed',
      'processing',
      'matched',
      'needs_review',
      'failed'
    )
  );


-- ============================================================================
-- Migration: 20261226110000_card_language.sql
-- ============================================================================
-- Add card language tracking to inventory_items and card_catalog_cache

alter table public.inventory_items
  add column if not exists language text not null default 'EN';

alter table public.card_catalog_cache
  add column if not exists language text not null default 'EN';

create index if not exists idx_inventory_items_org_language
  on public.inventory_items (org_id, language);

create index if not exists idx_card_catalog_cache_lookup_lang
  on public.card_catalog_cache (game, set_code, collector_number, finish, language);


-- ============================================================================
-- Migration: 20261226120000_org_billing_quota.sql
-- ============================================================================
-- DeckLedger Billing & Atomic Scan Quota Enforcement
-- Strictly scoped by org_id with RLS (read-only for org members, mutations via service_role).

CREATE TABLE IF NOT EXISTS public.org_billing (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  plan_id text NOT NULL DEFAULT 'trial'
    CHECK (plan_id IN ('trial', 'starter', 'shop_pro', 'scale')),
  status text NOT NULL DEFAULT 'trialing'
    CHECK (status IN ('trialing', 'active', 'past_due', 'canceled', 'expired')),
  stripe_customer_id text,
  stripe_subscription_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  trial_ends_at timestamptz DEFAULT (now() + interval '7 days'),
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  scans_used_this_period integer NOT NULL DEFAULT 0 CHECK (scans_used_this_period >= 0),
  bonus_scans_balance integer NOT NULL DEFAULT 0 CHECK (bonus_scans_balance >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_org_billing_stripe_customer
  ON public.org_billing(stripe_customer_id);

CREATE INDEX IF NOT EXISTS idx_org_billing_stripe_subscription
  ON public.org_billing(stripe_subscription_id);

CREATE TABLE IF NOT EXISTS public.billing_webhook_events (
  stripe_event_id text PRIMARY KEY,
  event_type text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.org_billing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_webhook_events ENABLE ROW LEVEL SECURITY;

-- Org members can read their own organization's billing row; only service_role can mutate.
DROP POLICY IF EXISTS "org_billing_select_member" ON public.org_billing;
CREATE POLICY "org_billing_select_member"
  ON public.org_billing
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.org_members m
      WHERE m.org_id = org_billing.org_id
        AND m.user_id = auth.uid()
    )
  );

-- Restrict direct client execution of quota mutation RPCs to service_role only.
CREATE OR REPLACE FUNCTION public.consume_scan_quota(
  p_org_id uuid,
  p_monthly_cap integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.org_billing%ROWTYPE;
  v_cap integer;
  v_source text := 'none';
  v_allowed boolean := false;
  v_pct integer := 100;
BEGIN
  -- Ensure a default trial row exists if org_billing was not initialized yet.
  INSERT INTO public.org_billing (org_id, plan_id, status, trial_ends_at)
  VALUES (p_org_id, 'trial', 'trialing', now() + interval '7 days')
  ON CONFLICT (org_id) DO NOTHING;

  SELECT *
  INTO v_row
  FROM public.org_billing
  WHERE org_id = p_org_id
  FOR UPDATE;

  v_cap := COALESCE(
    p_monthly_cap,
    CASE v_row.plan_id
      WHEN 'trial' THEN 50
      WHEN 'starter' THEN 1500
      WHEN 'shop_pro' THEN 6000
      WHEN 'scale' THEN 15000
      ELSE 50
    END
  );

  -- Check trial expiration or inactive subscription status.
  IF v_row.status NOT IN ('trialing', 'active') THEN
    v_pct := CASE WHEN v_cap > 0 THEN LEAST(100, ROUND((v_row.scans_used_this_period::numeric / v_cap) * 100)::integer) ELSE 100 END;
    RETURN jsonb_build_object(
      'allowed', false,
      'source', 'none',
      'scans_used', v_row.scans_used_this_period,
      'monthly_cap', v_cap,
      'bonus_balance', v_row.bonus_scans_balance,
      'usage_pct', v_pct
    );
  END IF;

  IF v_row.plan_id = 'trial' AND v_row.trial_ends_at IS NOT NULL AND v_row.trial_ends_at <= now() THEN
    UPDATE public.org_billing
    SET status = 'expired', updated_at = now()
    WHERE org_id = p_org_id;

    v_pct := CASE WHEN v_cap > 0 THEN LEAST(100, ROUND((v_row.scans_used_this_period::numeric / v_cap) * 100)::integer) ELSE 100 END;
    RETURN jsonb_build_object(
      'allowed', false,
      'source', 'none',
      'scans_used', v_row.scans_used_this_period,
      'monthly_cap', v_cap,
      'bonus_balance', v_row.bonus_scans_balance,
      'usage_pct', v_pct
    );
  END IF;

  -- Consume from monthly allowance first, then spill over to bonus_scans_balance.
  IF v_row.scans_used_this_period < v_cap THEN
    UPDATE public.org_billing
    SET scans_used_this_period = scans_used_this_period + 1,
        updated_at = now()
    WHERE org_id = p_org_id
    RETURNING * INTO v_row;
    v_allowed := true;
    v_source := 'monthly';
  ELSIF v_row.bonus_scans_balance > 0 THEN
    UPDATE public.org_billing
    SET bonus_scans_balance = bonus_scans_balance - 1,
        updated_at = now()
    WHERE org_id = p_org_id
    RETURNING * INTO v_row;
    v_allowed := true;
    v_source := 'bonus';
  ELSE
    v_allowed := false;
    v_source := 'none';
  END IF;

  v_pct := CASE WHEN v_cap > 0 THEN LEAST(100, ROUND((v_row.scans_used_this_period::numeric / v_cap) * 100)::integer) ELSE 100 END;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'source', v_source,
    'scans_used', v_row.scans_used_this_period,
    'monthly_cap', v_cap,
    'bonus_balance', v_row.bonus_scans_balance,
    'usage_pct', v_pct
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.refund_scan_quota(
  p_org_id uuid,
  p_source text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_source = 'monthly' THEN
    UPDATE public.org_billing
    SET scans_used_this_period = GREATEST(0, scans_used_this_period - 1),
        updated_at = now()
    WHERE org_id = p_org_id;
  ELSIF p_source = 'bonus' THEN
    UPDATE public.org_billing
    SET bonus_scans_balance = bonus_scans_balance + 1,
        updated_at = now()
    WHERE org_id = p_org_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.credit_bonus_scans(
  p_org_id uuid,
  p_scans integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.org_billing (org_id, plan_id, status, bonus_scans_balance)
  VALUES (p_org_id, 'trial', 'trialing', GREATEST(0, p_scans))
  ON CONFLICT (org_id) DO UPDATE
  SET bonus_scans_balance = public.org_billing.bonus_scans_balance + GREATEST(0, p_scans),
      updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.consume_scan_quota(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_scan_quota(uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.refund_scan_quota(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_scan_quota(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.credit_bonus_scans(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_bonus_scans(uuid, integer) TO service_role;


-- ============================================================================
-- Migration: 20261226130000_catalog_cache_keyless_pricing.sql
-- ============================================================================
-- Extend card_catalog_cache to support free keyless pricing sources
-- (Scryfall, YGOProDeck, TCGdex, Lorcast, SWU-DB) alongside TCGCSV with 24h price TTL.

ALTER TABLE public.card_catalog_cache
  ALTER COLUMN tcgplayer_product_id DROP NOT NULL,
  ALTER COLUMN category_id DROP NOT NULL,
  ALTER COLUMN group_id DROP NOT NULL;

ALTER TABLE public.card_catalog_cache
  ADD COLUMN IF NOT EXISTS card_key text,
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS currency_raw text NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS price_type text NOT NULL DEFAULT 'market',
  ADD COLUMN IF NOT EXISTS condition_basis text NOT NULL DEFAULT 'NM',
  ADD COLUMN IF NOT EXISTS sample_size integer,
  ADD COLUMN IF NOT EXISTS confidence text NOT NULL DEFAULT 'high',
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_card_catalog_cache_card_key
  ON public.card_catalog_cache (card_key)
  WHERE card_key IS NOT NULL;


-- ============================================================================
-- Migration: 20261226140000_mobile_pairing_pipeline.sql
-- ============================================================================
-- 20261226140000_mobile_pairing_pipeline.sql
-- Dedicated mobile pairing sessions + extended scan_items statuses for live pipeline

CREATE TABLE IF NOT EXISTS public.mobile_pairing_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  batch_id uuid NOT NULL REFERENCES public.scan_sessions(id) ON DELETE CASCADE,
  pairing_token text NOT NULL UNIQUE,
  short_code text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mobile_pairing_short_code
  ON public.mobile_pairing_sessions (short_code, status);

CREATE INDEX IF NOT EXISTS idx_mobile_pairing_batch
  ON public.mobile_pairing_sessions (batch_id);

ALTER TABLE public.mobile_pairing_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mobile_pairing_select_org_member" ON public.mobile_pairing_sessions;
CREATE POLICY "mobile_pairing_select_org_member"
  ON public.mobile_pairing_sessions
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.org_members m
      WHERE m.org_id = mobile_pairing_sessions.org_id
        AND m.user_id = auth.uid()
    )
  );

-- Extend scan_items with batch_id, diagnostic_reason, and live pipeline statuses
ALTER TABLE public.scan_items
  ADD COLUMN IF NOT EXISTS batch_id uuid,
  ADD COLUMN IF NOT EXISTS diagnostic_reason text;

CREATE INDEX IF NOT EXISTS idx_scan_items_batch_id
  ON public.scan_items (batch_id, created_at DESC);

ALTER TABLE public.scan_items
  DROP CONSTRAINT IF EXISTS scan_items_status_check;

ALTER TABLE public.scan_items
  ADD CONSTRAINT scan_items_status_check
  CHECK (
    status IN (
      'pending',
      'confirmed',
      'manual_review',
      'committed',
      'dismissed',
      'processing',
      'matched',
      'needs_review',
      'failed'
    )
  );


-- ============================================================================
-- Migration: 20261227000000_marketplace_settings.sql
-- ============================================================================
-- 20261227000000_marketplace_settings.sql: Add per-marketplace settings JSONB column
ALTER TABLE public.marketplace_connections
  ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '{}'::jsonb;

DROP VIEW IF EXISTS public.marketplace_connections_safe;
CREATE OR REPLACE VIEW public.marketplace_connections_safe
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
  updated_at,
  settings
FROM public.marketplace_connections;

GRANT SELECT (
  id, org_id, platform, account_label, external_store_id,
  status, mode, token_expires_at, settings, last_synced_at, created_at, updated_at
) ON public.marketplace_connections TO authenticated;
GRANT SELECT ON public.marketplace_connections_safe TO authenticated;


-- ============================================================================
-- Migration: 20261227000001_new_marketplaces.sql
-- ============================================================================
-- Expand platform CHECK constraints to support Mana Pool, WooCommerce, TCGplayer, and Cardmarket

DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT
      conrelid::regclass AS table_name,
      conname AS constraint_name
    FROM pg_constraint
    WHERE contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%platform%'
      AND conrelid::regclass::text IN (
        'marketplace_connections',
        'marketplace_listings',
        'orders',
        'platform_fee_configs',
        'repricing_rules',
        'repricing_proposals',
        'listing_templates',
        'marketplace_sync_queue',
        'marketplace_webhook_events',
        'public.marketplace_connections',
        'public.marketplace_listings',
        'public.orders',
        'public.platform_fee_configs',
        'public.repricing_rules',
        'public.repricing_proposals',
        'public.listing_templates',
        'public.marketplace_sync_queue',
        'public.marketplace_webhook_events'
      )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', rec.table_name, rec.constraint_name);
  END LOOP;
END $$;

ALTER TABLE IF EXISTS marketplace_connections
  DROP CONSTRAINT IF EXISTS marketplace_connections_platform_check,
  ADD CONSTRAINT marketplace_connections_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS marketplace_listings
  DROP CONSTRAINT IF EXISTS marketplace_listings_platform_check,
  ADD CONSTRAINT marketplace_listings_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS orders
  DROP CONSTRAINT IF EXISTS orders_platform_check,
  ADD CONSTRAINT orders_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket', 'manual')) NOT VALID;

ALTER TABLE IF EXISTS platform_fee_configs
  DROP CONSTRAINT IF EXISTS platform_fee_configs_platform_check,
  ADD CONSTRAINT platform_fee_configs_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS repricing_rules
  DROP CONSTRAINT IF EXISTS repricing_rules_platform_check,
  ADD CONSTRAINT repricing_rules_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS repricing_proposals
  DROP CONSTRAINT IF EXISTS repricing_proposals_platform_check,
  ADD CONSTRAINT repricing_proposals_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS listing_templates
  DROP CONSTRAINT IF EXISTS listing_templates_platform_check,
  ADD CONSTRAINT listing_templates_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS marketplace_sync_queue
  DROP CONSTRAINT IF EXISTS marketplace_sync_queue_platform_check,
  ADD CONSTRAINT marketplace_sync_queue_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;

ALTER TABLE IF EXISTS marketplace_webhook_events
  DROP CONSTRAINT IF EXISTS marketplace_webhook_events_platform_check,
  ADD CONSTRAINT marketplace_webhook_events_platform_check
  CHECK (platform IN ('ebay', 'shopify', 'wix', 'square', 'mana_pool', 'woocommerce', 'tcgplayer', 'cardmarket')) NOT VALID;


-- ============================================================================
-- Migration: 20261227000002_scan_corrections.sql
-- ============================================================================
-- ---------------------------------------------------------------------------
-- 20261227000002_scan_corrections.sql
-- Durable training/feedback dataset from manual fixes in Scanning Station
-- ---------------------------------------------------------------------------

create table if not exists public.scan_corrections (
  id uuid primary key default gen_random_uuid(),
  scan_item_id uuid references public.scan_items(id) on delete set null,
  workspace_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid,
  game text not null,
  image_url text,
  bottom_strip_url text,
  ai_prediction jsonb not null default '{}'::jsonb,
  corrected_values jsonb not null default '{}'::jsonb,
  error_types text[] not null default '{}',
  created_at timestamptz not null default now()
);

create unique index if not exists idx_scan_corrections_workspace_scan_item
  on public.scan_corrections (workspace_id, scan_item_id)
  where scan_item_id is not null;

create index if not exists idx_scan_corrections_game_created
  on public.scan_corrections (workspace_id, game, created_at desc);

alter table public.scan_corrections enable row level security;

drop policy if exists "scan_corrections_org_select" on public.scan_corrections;
create policy "scan_corrections_org_select"
  on public.scan_corrections
  for select
  using (
    workspace_id in (
      select org_id from public.org_members where user_id = auth.uid()
    )
  );

drop policy if exists "scan_corrections_org_insert" on public.scan_corrections;
create policy "scan_corrections_org_insert"
  on public.scan_corrections
  for insert
  with check (
    workspace_id in (
      select org_id from public.org_members where user_id = auth.uid()
    )
  );

drop policy if exists "scan_corrections_org_update" on public.scan_corrections;
create policy "scan_corrections_org_update"
  on public.scan_corrections
  for update
  using (
    workspace_id in (
      select org_id from public.org_members where user_id = auth.uid()
    )
  )
  with check (
    workspace_id in (
      select org_id from public.org_members where user_id = auth.uid()
    )
  );


-- ============================================================================
-- Migration: 20261228000001_seed_new_marketplace_fees.sql
-- ============================================================================
-- Seed default platform_fee_configs for Mana Pool, WooCommerce, TCGplayer, and Cardmarket
-- and backfill existing organizations.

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

INSERT INTO public.platform_fee_configs (org_id, platform, currency, percent_fee, fixed_fee)
SELECT
  o.id,
  v.platform,
  COALESCE(NULLIF(o.base_currency, ''), NULLIF(o.currency, ''), 'USD'),
  v.percent_fee,
  v.fixed_fee
FROM public.organizations o
CROSS JOIN (
  VALUES
    ('mana_pool', 8.5000, 0.30),
    ('woocommerce', 2.9000, 0.30),
    ('tcgplayer', 10.2500, 0.30),
    ('cardmarket', 5.0000, 0.00)
) AS v(platform, percent_fee, fixed_fee)
ON CONFLICT (org_id, platform) DO NOTHING;


-- ============================================================================
-- Migration: 20261228000002_tcgplayer_csv_roundtrip.sql
-- ============================================================================
-- TCGplayer CSV round-trip sync:
-- 1. Add tcgplayer_id + fallback match metadata to inventory_items
-- 2. Add shipping weight, value of products, tracking, carrier, and import metadata to orders

ALTER TABLE IF EXISTS public.inventory_items
  ADD COLUMN IF NOT EXISTS tcgplayer_id TEXT,
  ADD COLUMN IF NOT EXISTS tcgplayer_match_meta JSONB;

CREATE INDEX IF NOT EXISTS idx_inventory_items_org_tcgplayer_id
  ON public.inventory_items (org_id, tcgplayer_id)
  WHERE tcgplayer_id IS NOT NULL;

ALTER TABLE IF EXISTS public.orders
  ADD COLUMN IF NOT EXISTS product_weight_oz numeric(10,2),
  ADD COLUMN IF NOT EXISTS value_of_products numeric(12,2),
  ADD COLUMN IF NOT EXISTS tracking_number text,
  ADD COLUMN IF NOT EXISTS carrier text,
  ADD COLUMN IF NOT EXISTS shipping_address text,
  ADD COLUMN IF NOT EXISTS import_meta jsonb;


-- ============================================================================
-- Migration: 20261228000003_order_tracking_confirmation.sql
-- ============================================================================
-- 20261228000003_order_tracking_confirmation.sql: Tracking Exported -> Confirmed Shipped fulfillment workflow

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_status_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_status_check
  CHECK (
    status IN (
      'open',
      'pending',
      'paid',
      'imported',
      'picked',
      'packed',
      'tracking_exported',
      'confirmed_shipped',
      'shipped',
      'needs_attention',
      'canceled',
      'refunded'
    )
  ) NOT VALID;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS tracking_exported_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmed_shipped_at timestamptz,
  ADD COLUMN IF NOT EXISTS tracking_export_batch_id text,
  ADD COLUMN IF NOT EXISTS fulfillment_note text;

CREATE INDEX IF NOT EXISTS idx_orders_org_status_ordered
  ON public.orders (org_id, status, ordered_at ASC);

CREATE INDEX IF NOT EXISTS idx_orders_org_tracking_batch
  ON public.orders (org_id, tracking_export_batch_id)
  WHERE tracking_export_batch_id IS NOT NULL;


-- ============================================================================
-- Migration: 20261228000004_scan_items_diagnostic_reason_index.sql
-- ============================================================================
-- Ensure scan_items has diagnostic_reason for tracking why cards enter Confirm printing
-- Safe to run on both fresh and existing databases.

ALTER TABLE public.scan_items
  ADD COLUMN IF NOT EXISTS diagnostic_reason TEXT;

COMMENT ON COLUMN public.scan_items.diagnostic_reason IS
  'Reason a scanned card required manual review or Confirm printing (e.g. multiple_sets_same_number_total, missing_set_total, catalog_miss, symbol_glare, code_unreadable).';

-- Partial index to make querying flagged / stuck rows fast
CREATE INDEX IF NOT EXISTS idx_scan_items_diagnostic_reason
  ON public.scan_items (diagnostic_reason)
  WHERE diagnostic_reason IS NOT NULL;


-- ============================================================================
-- Migration: 20261228180000_sync_org_billing_with_plan_tier.sql
-- ============================================================================
-- Ensure org_billing stays in sync with organizations.plan_tier for orgs without a Stripe subscription,
-- preventing paid/upgraded orgs (e.g. business/scale, pro/shop_pro, starter) from being stuck on an
-- auto-created or expired 50-scan trial row.

-- 1. Backfill missing org_billing rows from organizations.plan_tier
INSERT INTO public.org_billing (
  org_id,
  plan_id,
  status,
  trial_ends_at,
  current_period_start,
  current_period_end
)
SELECT
  o.id,
  CASE o.plan_tier
    WHEN 'business' THEN 'scale'
    WHEN 'pro' THEN 'shop_pro'
    WHEN 'starter' THEN 'starter'
    ELSE 'trial'
  END,
  CASE
    WHEN o.plan_tier IN ('starter', 'pro', 'business') THEN
      CASE
        WHEN o.billing_status IN ('past_due', 'canceled', 'expired') THEN o.billing_status
        ELSE 'active'
      END
    ELSE 'trialing'
  END,
  CASE
    WHEN o.plan_tier IN ('starter', 'pro', 'business') THEN NULL
    ELSE now() + interval '7 days'
  END,
  date_trunc('month', now()),
  date_trunc('month', now()) + interval '1 month'
FROM public.organizations o
WHERE NOT EXISTS (
  SELECT 1 FROM public.org_billing b WHERE b.org_id = o.id
);

-- 2. Sync any existing non-Stripe trial rows whose organization already has a paid plan_tier
UPDATE public.org_billing b
SET
  plan_id = CASE o.plan_tier
    WHEN 'business' THEN 'scale'
    WHEN 'pro' THEN 'shop_pro'
    WHEN 'starter' THEN 'starter'
    ELSE b.plan_id
  END,
  status = CASE
    WHEN o.billing_status IN ('past_due', 'canceled', 'expired') THEN o.billing_status
    ELSE 'active'
  END,
  trial_ends_at = NULL,
  updated_at = now()
FROM public.organizations o
WHERE b.org_id = o.id
  AND b.stripe_subscription_id IS NULL
  AND b.plan_id = 'trial'
  AND o.plan_tier IN ('starter', 'pro', 'business');

-- 3. Update consume_scan_quota to initialize/sync from organizations.plan_tier when no Stripe subscription is attached
CREATE OR REPLACE FUNCTION public.consume_scan_quota(
  p_org_id uuid,
  p_monthly_cap integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.org_billing%ROWTYPE;
  v_org_plan_tier text;
  v_org_billing_status text;
  v_expected_plan_id text;
  v_expected_status text;
  v_cap integer;
  v_source text := 'none';
  v_allowed boolean := false;
  v_pct integer := 100;
BEGIN
  SELECT o.plan_tier, o.billing_status
  INTO v_org_plan_tier, v_org_billing_status
  FROM public.organizations o
  WHERE o.id = p_org_id;

  v_expected_plan_id := CASE v_org_plan_tier
    WHEN 'business' THEN 'scale'
    WHEN 'pro' THEN 'shop_pro'
    WHEN 'starter' THEN 'starter'
    ELSE 'trial'
  END;

  v_expected_status := CASE
    WHEN v_expected_plan_id <> 'trial' THEN
      CASE
        WHEN v_org_billing_status IN ('past_due', 'canceled', 'expired') THEN v_org_billing_status
        ELSE 'active'
      END
    ELSE 'trialing'
  END;

  -- Ensure a row exists initialized from organizations.plan_tier if org_billing was not created yet.
  INSERT INTO public.org_billing (
    org_id,
    plan_id,
    status,
    trial_ends_at,
    current_period_start,
    current_period_end
  )
  VALUES (
    p_org_id,
    v_expected_plan_id,
    v_expected_status,
    CASE WHEN v_expected_plan_id = 'trial' THEN now() + interval '7 days' ELSE NULL END,
    date_trunc('month', now()),
    date_trunc('month', now()) + interval '1 month'
  )
  ON CONFLICT (org_id) DO NOTHING;

  SELECT *
  INTO v_row
  FROM public.org_billing
  WHERE org_id = p_org_id
  FOR UPDATE;

  -- If this org has no Stripe subscription and is still on a trial row while organizations.plan_tier
  -- is a paid tier, sync org_billing so the org receives its actual plan allowance.
  IF v_row.stripe_subscription_id IS NULL
     AND v_row.plan_id = 'trial'
     AND v_expected_plan_id <> 'trial' THEN
    UPDATE public.org_billing
    SET plan_id = v_expected_plan_id,
        status = v_expected_status,
        trial_ends_at = NULL,
        updated_at = now()
    WHERE org_id = p_org_id
    RETURNING * INTO v_row;
  END IF;

  v_cap := COALESCE(
    p_monthly_cap,
    CASE v_row.plan_id
      WHEN 'trial' THEN 50
      WHEN 'starter' THEN 1500
      WHEN 'shop_pro' THEN 6000
      WHEN 'scale' THEN 15000
      ELSE 50
    END
  );

  -- Check trial expiration or inactive subscription status.
  IF v_row.status NOT IN ('trialing', 'active') THEN
    v_pct := CASE WHEN v_cap > 0 THEN LEAST(100, ROUND((v_row.scans_used_this_period::numeric / v_cap) * 100)::integer) ELSE 100 END;
    RETURN jsonb_build_object(
      'allowed', false,
      'source', 'none',
      'scans_used', v_row.scans_used_this_period,
      'monthly_cap', v_cap,
      'bonus_balance', v_row.bonus_scans_balance,
      'usage_pct', v_pct
    );
  END IF;

  IF v_row.plan_id = 'trial' AND v_row.trial_ends_at IS NOT NULL AND v_row.trial_ends_at <= now() THEN
    UPDATE public.org_billing
    SET status = 'expired', updated_at = now()
    WHERE org_id = p_org_id;

    v_pct := CASE WHEN v_cap > 0 THEN LEAST(100, ROUND((v_row.scans_used_this_period::numeric / v_cap) * 100)::integer) ELSE 100 END;
    RETURN jsonb_build_object(
      'allowed', false,
      'source', 'none',
      'scans_used', v_row.scans_used_this_period,
      'monthly_cap', v_cap,
      'bonus_balance', v_row.bonus_scans_balance,
      'usage_pct', v_pct
    );
  END IF;

  -- Consume from monthly allowance first, then spill over to bonus_scans_balance.
  IF v_row.scans_used_this_period < v_cap THEN
    UPDATE public.org_billing
    SET scans_used_this_period = scans_used_this_period + 1,
        updated_at = now()
    WHERE org_id = p_org_id
    RETURNING * INTO v_row;
    v_allowed := true;
    v_source := 'monthly';
  ELSIF v_row.bonus_scans_balance > 0 THEN
    UPDATE public.org_billing
    SET bonus_scans_balance = bonus_scans_balance - 1,
        updated_at = now()
    WHERE org_id = p_org_id
    RETURNING * INTO v_row;
    v_allowed := true;
    v_source := 'bonus';
  ELSE
    v_allowed := false;
    v_source := 'none';
  END IF;

  v_pct := CASE WHEN v_cap > 0 THEN LEAST(100, ROUND((v_row.scans_used_this_period::numeric / v_cap) * 100)::integer) ELSE 100 END;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'source', v_source,
    'scans_used', v_row.scans_used_this_period,
    'monthly_cap', v_cap,
    'bonus_balance', v_row.bonus_scans_balance,
    'usage_pct', v_pct
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_scan_quota(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_scan_quota(uuid, integer) TO service_role;


-- ============================================================================
-- Migration: 20261228181500_repricing_rules_extended_columns.sql
-- ============================================================================
-- Add extended RepricingRule columns to public.repricing_rules so rules saved from
-- PriceRulesView (including condition_filter, language_filter, min_market_price, etc.)
-- persist without schema-cache errors.

ALTER TABLE public.repricing_rules
  ADD COLUMN IF NOT EXISTS platforms text[],
  ADD COLUMN IF NOT EXISTS condition_filter text,
  ADD COLUMN IF NOT EXISTS language_filter text,
  ADD COLUMN IF NOT EXISTS min_market_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS skip_non_english boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fee_percent_override numeric(6,4),
  ADD COLUMN IF NOT EXISTS fixed_fee_override numeric(10,2),
  ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 10;

DO $$
BEGIN
  -- Drop the old constraint first so normalizing legacy rows doesn't trip it
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'repricing_rules_rounding_mode_check'
  ) THEN
    ALTER TABLE public.repricing_rules DROP CONSTRAINT repricing_rules_rounding_mode_check;
  END IF;

  -- Normalize any legacy or null rounding_mode values before enforcing the updated check constraint
  UPDATE public.repricing_rules
  SET rounding_mode = CASE
    WHEN rounding_mode IN ('charm', 'nearest_dollar', 'quarter', 'exact') THEN rounding_mode
    WHEN rounding_mode IN ('none', 'raw') THEN 'exact'
    WHEN rounding_mode ILIKE '%nearest%' OR rounding_mode ILIKE '%dollar%' THEN 'nearest_dollar'
    WHEN rounding_mode ILIKE '%quarter%' THEN 'quarter'
    ELSE 'charm'
  END
  WHERE rounding_mode IS NULL
     OR rounding_mode NOT IN ('charm', 'nearest_dollar', 'quarter', 'exact');

  ALTER TABLE public.repricing_rules
    ADD CONSTRAINT repricing_rules_rounding_mode_check
    CHECK (rounding_mode IN ('charm', 'nearest_dollar', 'quarter', 'exact'));
END $$;


-- ============================================================================
-- Migration: 20261228192500_fx_rates.sql
-- ============================================================================
-- Create fx_rates table for daily USD -> CAD/EUR/GBP reference exchange rates
CREATE TABLE IF NOT EXISTS public.fx_rates (
  base_currency text NOT NULL,
  target_currency text NOT NULL,
  rate numeric(12,6) NOT NULL CHECK (rate > 0),
  source text NOT NULL DEFAULT 'frankfurter',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (base_currency, target_currency)
);

ALTER TABLE public.fx_rates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fx_rates_select_authenticated" ON public.fx_rates;
CREATE POLICY "fx_rates_select_authenticated"
  ON public.fx_rates
  FOR SELECT
  TO authenticated
  USING (true);

REVOKE INSERT, UPDATE, DELETE ON public.fx_rates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.fx_rates TO authenticated;
GRANT ALL ON public.fx_rates TO service_role;

INSERT INTO public.fx_rates (base_currency, target_currency, rate, source)
VALUES
  ('USD', 'CAD', 1.380000, 'seed_default'),
  ('USD', 'EUR', 0.920000, 'seed_default'),
  ('USD', 'GBP', 0.790000, 'seed_default')
ON CONFLICT (base_currency, target_currency) DO NOTHING;


-- ============================================================================
-- Migration: 20261228194500_scan_items_event_fingerprint.sql
-- ============================================================================
-- Add event_fingerprint to scan_items for per-session idempotent deduplication
-- Derived from session_id + per-capture idempotency_key (never card name or filename alone),
-- so 5+ physical copies of the same card in one batch are preserved while retries stay idempotent.

ALTER TABLE public.scan_items
  ADD COLUMN IF NOT EXISTS event_fingerprint text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_scan_items_session_event_fingerprint
  ON public.scan_items (session_id, event_fingerprint)
  WHERE event_fingerprint IS NOT NULL;


-- ============================================================================
-- Migration: 20261229000001_scale_tier_and_inventory_packs.sql
-- ============================================================================
-- Add Scale tier (50,000 scans / 250,000 inventory / 15 seats), Store tier alias,
-- and stackable +50k Inventory Slots add-on quantity on org_billing.

ALTER TABLE public.org_billing
  ADD COLUMN IF NOT EXISTS inventory_pack_qty integer NOT NULL DEFAULT 0
  CHECK (inventory_pack_qty >= 0);

ALTER TABLE public.org_billing
  DROP CONSTRAINT IF EXISTS org_billing_plan_id_check;

ALTER TABLE public.org_billing
  ADD CONSTRAINT org_billing_plan_id_check
  CHECK (plan_id IN ('trial', 'starter', 'shop_pro', 'store', 'scale'));

ALTER TABLE public.organizations
  DROP CONSTRAINT IF EXISTS organizations_plan_tier_check;

ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_plan_tier_check
  CHECK (plan_tier IN ('starter', 'pro', 'business', 'scale'));

CREATE OR REPLACE FUNCTION public.consume_scan_quota(
  p_org_id uuid,
  p_monthly_cap integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.org_billing%ROWTYPE;
  v_org_plan_tier text;
  v_org_billing_status text;
  v_expected_plan_id text;
  v_expected_status text;
  v_cap integer;
  v_source text := 'none';
  v_allowed boolean := false;
  v_pct integer := 100;
BEGIN
  SELECT o.plan_tier, o.billing_status
  INTO v_org_plan_tier, v_org_billing_status
  FROM public.organizations o
  WHERE o.id = p_org_id;

  v_expected_plan_id := CASE v_org_plan_tier
    WHEN 'scale' THEN 'scale'
    WHEN 'business' THEN 'store'
    WHEN 'pro' THEN 'shop_pro'
    WHEN 'starter' THEN 'starter'
    ELSE 'trial'
  END;

  v_expected_status := CASE
    WHEN v_org_plan_tier IN ('starter', 'pro', 'business', 'scale') THEN
      CASE
        WHEN v_org_billing_status IN ('past_due', 'canceled', 'expired') THEN v_org_billing_status
        ELSE 'active'
      END
    ELSE 'trialing'
  END;

  INSERT INTO public.org_billing (
    org_id,
    plan_id,
    status,
    trial_ends_at,
    current_period_start,
    current_period_end
  )
  VALUES (
    p_org_id,
    v_expected_plan_id,
    v_expected_status,
    CASE WHEN v_expected_plan_id = 'trial' THEN now() + interval '7 days' ELSE NULL END,
    date_trunc('month', now()),
    date_trunc('month', now()) + interval '1 month'
  )
  ON CONFLICT (org_id) DO NOTHING;

  SELECT *
  INTO v_row
  FROM public.org_billing
  WHERE org_id = p_org_id
  FOR UPDATE;

  IF v_row.stripe_subscription_id IS NULL
     AND v_row.plan_id = 'trial'
     AND v_org_plan_tier IN ('starter', 'pro', 'business', 'scale') THEN
    UPDATE public.org_billing
    SET
      plan_id = v_expected_plan_id,
      status = v_expected_status,
      trial_ends_at = NULL,
      updated_at = now()
    WHERE org_id = p_org_id
    RETURNING * INTO v_row;
  END IF;

  v_cap := COALESCE(
    p_monthly_cap,
    CASE v_row.plan_id
      WHEN 'trial' THEN 50
      WHEN 'starter' THEN 3000
      WHEN 'shop_pro' THEN 8000
      WHEN 'store' THEN 20000
      WHEN 'scale' THEN 50000
      ELSE 50
    END
  );

  IF v_row.status NOT IN ('trialing', 'active') THEN
    v_pct := CASE WHEN v_cap > 0 THEN LEAST(100, ROUND((v_row.scans_used_this_period::numeric / v_cap) * 100)::integer) ELSE 100 END;
    RETURN jsonb_build_object(
      'allowed', false,
      'source', 'none',
      'scans_used', v_row.scans_used_this_period,
      'monthly_cap', v_cap,
      'bonus_balance', v_row.bonus_scans_balance,
      'usage_pct', v_pct
    );
  END IF;

  IF v_row.plan_id = 'trial' AND v_row.trial_ends_at IS NOT NULL AND v_row.trial_ends_at <= now() THEN
    UPDATE public.org_billing
    SET status = 'expired', updated_at = now()
    WHERE org_id = p_org_id;

    v_pct := CASE WHEN v_cap > 0 THEN LEAST(100, ROUND((v_row.scans_used_this_period::numeric / v_cap) * 100)::integer) ELSE 100 END;
    RETURN jsonb_build_object(
      'allowed', false,
      'source', 'none',
      'scans_used', v_row.scans_used_this_period,
      'monthly_cap', v_cap,
      'bonus_balance', v_row.bonus_scans_balance,
      'usage_pct', v_pct
    );
  END IF;

  IF v_row.scans_used_this_period < v_cap THEN
    UPDATE public.org_billing
    SET scans_used_this_period = scans_used_this_period + 1,
        updated_at = now()
    WHERE org_id = p_org_id
    RETURNING * INTO v_row;
    v_allowed := true;
    v_source := 'monthly';
  ELSIF v_row.bonus_scans_balance > 0 THEN
    UPDATE public.org_billing
    SET bonus_scans_balance = bonus_scans_balance - 1,
        updated_at = now()
    WHERE org_id = p_org_id
    RETURNING * INTO v_row;
    v_allowed := true;
    v_source := 'bonus';
  ELSE
    v_allowed := false;
    v_source := 'none';
  END IF;

  v_pct := CASE WHEN v_cap > 0 THEN LEAST(100, ROUND((v_row.scans_used_this_period::numeric / v_cap) * 100)::integer) ELSE 100 END;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'source', v_source,
    'scans_used', v_row.scans_used_this_period,
    'monthly_cap', v_cap,
    'bonus_balance', v_row.bonus_scans_balance,
    'usage_pct', v_pct
  );
END;
$$;


-- ============================================================================
-- Migration: 20261229000002_p1_perf_indexes_and_sync_claim.sql
-- ============================================================================
-- P1-1: Composite indexes for inventory_items and scan_items
-- Note: Supabase migrations execute inside a transaction block, so `CONCURRENTLY`
-- cannot be used here. For large live production tables with active writes, run
-- `CREATE INDEX CONCURRENTLY IF NOT EXISTS ...` manually outside a transaction.

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_inventory_items_org_active_created
  ON public.inventory_items (org_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_scan_items_org_created
  ON public.scan_items (org_id, created_at DESC, id DESC);

-- P1-4: Atomic job claiming for marketplace_sync_queue using FOR UPDATE SKIP LOCKED
ALTER TABLE public.marketplace_sync_queue
  ADD COLUMN IF NOT EXISTS claimed_by text,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

CREATE OR REPLACE FUNCTION public.claim_marketplace_sync_jobs(
  p_limit integer DEFAULT 25,
  p_worker_id text DEFAULT NULL,
  p_org_id uuid DEFAULT NULL
)
RETURNS SETOF public.marketplace_sync_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT q.id
    FROM public.marketplace_sync_queue q
    WHERE q.status IN ('queued', 'retrying')
      AND q.next_attempt_at <= now()
      AND (p_org_id IS NULL OR q.org_id = p_org_id)
    ORDER BY q.created_at ASC, q.id ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.marketplace_sync_queue target
  SET
    status = 'processing',
    claimed_by = p_worker_id,
    claimed_at = now(),
    updated_at = now()
  FROM candidate
  WHERE target.id = candidate.id
  RETURNING target.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_marketplace_sync_jobs(integer, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_marketplace_sync_jobs(integer, text, uuid) TO service_role;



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

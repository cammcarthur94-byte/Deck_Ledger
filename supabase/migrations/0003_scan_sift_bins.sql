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

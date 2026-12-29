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

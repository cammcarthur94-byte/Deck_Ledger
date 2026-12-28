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

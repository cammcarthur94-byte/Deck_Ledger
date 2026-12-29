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

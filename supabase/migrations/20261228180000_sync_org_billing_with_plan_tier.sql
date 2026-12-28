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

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
